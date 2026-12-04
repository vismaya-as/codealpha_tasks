require('dotenv').config();
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const bcrypt = require('bcrypt');
const helmet = require('helmet');
const multer = require('multer');
const { Server } = require('socket.io');
const db = require('./config/db');
const { requireAuth } = require('./middleware/auth');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const port = Number(process.env.PORT || 3000);
const sessionOptions = {
  secret: process.env.SESSION_SECRET || 'development-only-change-this-secret',
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 24 * 7 }
};
const sessionStore = new MySQLStore({
  host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
  database: (process.env.DB_NAME || 'gani').trim(), createDatabaseTable: true
});
const sessionMiddleware = session({ ...sessionOptions, store: sessionStore });

app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://www.youtube.com', 'https://s.ytimg.com'], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'], frameSrc: ["'self'", 'https://www.youtube-nocookie.com'], imgSrc: ["'self'", 'data:', 'https:'], mediaSrc: ["'self'", 'blob:', 'https:'], connectSrc: ["'self'", 'ws:', 'wss:'] } } }));
app.use(express.json({ limit: '40kb' }));
app.use(express.urlencoded({ extended: false, limit: '40kb' }));
app.use(sessionMiddleware);
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads',express.static(path.join(__dirname,'uploads'),{fallthrough:false,immutable:true,maxAge:'1d'}));
io.engine.use(sessionMiddleware);

const q = async (sql, params = []) => { const [rows] = await db.execute(sql, params); return rows; };
const publicUser = u => ({ id: u.id, username: u.username, full_name: u.full_name, bio: u.bio, avatar_url: u.avatar_url, cover_url: u.cover_url, is_private: !!u.is_private });
const notify = async (userId, actorId, kind, body, entityId = null) => {
  if (!userId || userId === actorId) return;
  const r = await db.execute('INSERT INTO notifications(user_id,actor_id,kind,body,entity_id) VALUES(?,?,?,?,?)', [userId, actorId || null, kind, body, entityId]);
  const rows = await q('SELECT * FROM notifications WHERE id=?', [r[0].insertId]);
  io.to(`user:${userId}`).emit('notification', rows[0]);
};
const blockedEither = async (a, b) => (await q('SELECT 1 FROM blocked_users WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)', [a,b,b,a])).length > 0;
const canSeeProfile = async (viewerId, target) => !target.is_private || viewerId === target.id || (await q('SELECT 1 FROM follows WHERE follower_id=? AND followed_id=?', [viewerId,target.id])).length > 0;
const canSeePost = async (viewerId, post) => {
  if (!post || await blockedEither(viewerId,post.user_id)) return false;
  const following=viewerId===post.user_id||(await q('SELECT 1 FROM follows WHERE follower_id=? AND followed_id=?',[viewerId,post.user_id])).length>0;
  const owner=(await q('SELECT is_private FROM users WHERE id=?',[post.user_id]))[0];
  return !!owner && (viewerId===post.user_id || (!owner.is_private || following) && (post.visibility==='public' || following));
};
const audioUpload=multer({storage:multer.diskStorage({destination:path.join(__dirname,'uploads'),filename:(req,file,done)=>{const mime=file.mimetype.split(';')[0];done(null,`${req.session.user.id}-${Date.now()}${({ 'audio/webm':'.webm','audio/ogg':'.ogg','audio/mpeg':'.mp3','audio/wav':'.wav','audio/x-wav':'.wav','audio/mp4':'.m4a' })[mime]||'.audio'}`)}}),limits:{fileSize:20*1024*1024},fileFilter:(req,file,done)=>['audio/webm','audio/ogg','audio/mpeg','audio/wav','audio/x-wav','audio/mp4'].includes(file.mimetype.split(';')[0])?done(null,true):done(new Error('Upload a WebM, OGG, MP3, WAV, or M4A audio recording.'))});

app.get('/api/health', async (_req, res) => {
  try { await db.query('SELECT 1'); res.json({ status: 'ok', app: 'GANI' }); }
  catch { res.status(503).json({ status: 'database unavailable' }); }
});

app.post('/api/auth/register', async (req, res, next) => {
  try {
    const { full_name, username, email, password, genres = [], artists = [], languages = [] } = req.body;
    if (!full_name?.trim() || !/^[a-zA-Z0-9_]{3,30}$/.test(username || '') || !/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 10 || password.length > 72)
      return res.status(400).json({ error: 'Enter your name, a 3–30 character username, a valid email, and a password of at least 10 characters.' });
    const password_hash = await bcrypt.hash(password, 12);
    const [result] = await db.execute('INSERT INTO users(full_name,username,email,password_hash) VALUES(?,?,?,?)', [full_name.trim(), username.toLowerCase(), email.trim().toLowerCase(), password_hash]);
    const prefs = [...new Set([...(genres || []).map(v => ['genre',v]), ...(artists || []).map(v => ['artist',v]), ...(languages || []).map(v => ['language',v])])].filter(([,v]) => typeof v === 'string' && v.trim()).slice(0,30);
    for (const [category,value] of prefs) await db.execute('INSERT IGNORE INTO user_music_preferences(user_id,category,value) VALUES(?,?,?)', [result.insertId,category,value.trim().slice(0,120)]);
    req.session.user = { id: result.insertId, username: username.toLowerCase(), full_name: full_name.trim() };
    res.status(201).json({ user: req.session.user });
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That email or username is already in use.' }); next(e); }
});
app.post('/api/auth/login', async (req, res, next) => {
  try {
    const identity = (req.body.identity || '').trim().toLowerCase();
    const rows = await q('SELECT id,username,full_name,password_hash FROM users WHERE email=? OR username=? LIMIT 1', [identity,identity]);
    if (!rows[0] || !(await bcrypt.compare(req.body.password || '', rows[0].password_hash))) return res.status(401).json({ error: 'Email/username or password is incorrect.' });
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.user = { id: rows[0].id, username: rows[0].username, full_name: rows[0].full_name };
      req.session.save(error => error ? next(error) : res.json({ user: req.session.user }));
    });
  } catch (e) { next(e); }
});
app.post('/api/auth/logout', (req,res) => req.session.destroy(() => { res.clearCookie('connect.sid'); res.json({ ok: true }); }));
app.get('/api/me', requireAuth, async (req,res,next) => {
  try {
    const rows = await q('SELECT id,username,email,full_name,bio,avatar_url,cover_url,is_private,discoverable,message_policy FROM users WHERE id=?', [req.session.user.id]);
    const preferences = await q('SELECT category,value FROM user_music_preferences WHERE user_id=? ORDER BY category,value', [req.session.user.id]);
    const [followers,following] = await Promise.all([
      q('SELECT COUNT(*) n FROM follows WHERE followed_id=?',[req.session.user.id]), q('SELECT COUNT(*) n FROM follows WHERE follower_id=?',[req.session.user.id])
    ]);
    res.json({ user: { ...rows[0], is_private: !!rows[0].is_private, discoverable: !!rows[0].discoverable }, preferences, counts: { followers: followers[0].n, following: following[0].n } });
  } catch(e) { next(e); }
});

app.patch('/api/profile', requireAuth, async (req,res,next) => {
  try {
    const { full_name, bio, avatar_url, cover_url, is_private, discoverable, message_policy, preferences = [] } = req.body;
    if (full_name !== undefined && !String(full_name).trim()) return res.status(400).json({ error: 'Name cannot be empty.' });
    const safeUrl = v => !v ? null : (/^https:\/\//i.test(v) ? String(v).slice(0,500) : null);
    await db.execute('UPDATE users SET full_name=COALESCE(?,full_name),bio=COALESCE(?,bio),avatar_url=COALESCE(?,avatar_url),cover_url=COALESCE(?,cover_url),is_private=COALESCE(?,is_private),discoverable=COALESCE(?,discoverable),message_policy=COALESCE(?,message_policy) WHERE id=?', [full_name?.trim() || null, bio === undefined ? null : String(bio).slice(0,280), avatar_url === undefined ? null : safeUrl(avatar_url), cover_url === undefined ? null : safeUrl(cover_url), typeof is_private === 'boolean' ? is_private : null, typeof discoverable === 'boolean' ? discoverable : null, ['everyone','following','nobody'].includes(message_policy) ? message_policy : null, req.session.user.id]);
    if (Array.isArray(preferences)) {
      await db.execute('DELETE FROM user_music_preferences WHERE user_id=?',[req.session.user.id]);
      for (const p of preferences.slice(0,50)) if (p && ['genre','artist','song','language','album'].includes(p.category) && typeof p.value === 'string' && p.value.trim()) await db.execute('INSERT IGNORE INTO user_music_preferences(user_id,category,value) VALUES(?,?,?)',[req.session.user.id,p.category,p.value.trim().slice(0,120)]);
    }
    res.json({ ok:true });
  } catch(e) { next(e); }
});

app.get('/api/feed', requireAuth, async (req,res,next) => {
  try {
    const tab = req.query.tab === 'following' ? 'following' : 'discover';
    const followJoin = tab === 'following' ? 'JOIN follows f ON f.followed_id=p.user_id AND f.follower_id=?' : '';
    const params = tab === 'following' ? [req.session.user.id,req.session.user.id,req.session.user.id] : [req.session.user.id,req.session.user.id];
    const rows = await q(`SELECT p.*,u.username,u.full_name,u.avatar_url,(SELECT COUNT(*) FROM post_likes l WHERE l.post_id=p.id) like_count,(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) comment_count,EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id=p.id AND l.user_id=?) liked FROM posts p ${followJoin} JOIN users u ON u.id=p.user_id WHERE (p.user_id=? OR (u.is_private=0 AND p.visibility='public') OR EXISTS(SELECT 1 FROM follows fx WHERE fx.follower_id=? AND fx.followed_id=p.user_id)) AND NOT EXISTS(SELECT 1 FROM blocked_users b WHERE (b.blocker_id=? AND b.blocked_id=p.user_id) OR (b.blocker_id=p.user_id AND b.blocked_id=?)) ORDER BY p.created_at DESC LIMIT 60`, tab === 'following' ? [req.session.user.id,...params,req.session.user.id,req.session.user.id] : [req.session.user.id,...params,req.session.user.id,req.session.user.id]);
    res.json({ posts: rows });
  } catch(e) { next(e); }
});
app.post('/api/posts', requireAuth, async (req,res,next) => {
  try {
    const body = String(req.body.body || '').trim();
    const attachment = String(req.body.attachment_url || '').trim();
    if (!body && !attachment) return res.status(400).json({ error: 'Add a note or a music link first.' });
    if (body.length > 3000 || attachment.length > 1000) return res.status(400).json({ error: 'Your post is too long.' });
    if (attachment && !/^https:\/\//i.test(attachment)) return res.status(400).json({ error: 'Music links must start with https://.' });
    const type = ['link','audio','image','playlist'].includes(req.body.attachment_type) ? req.body.attachment_type : (attachment ? 'link' : null);
    const [r] = await db.execute('INSERT INTO posts(user_id,body,attachment_url,attachment_type,visibility) VALUES(?,?,?,?,?)',[req.session.user.id,body,attachment || null,type,req.body.visibility === 'followers' ? 'followers' : 'public']);
    res.status(201).json({ id:r.insertId });
  } catch(e) { next(e); }
});
app.post('/api/recordings',requireAuth,(req,res,next)=>audioUpload.single('audio')(req,res,err=>{if(err)return res.status(err.code==='LIMIT_FILE_SIZE'?413:400).json({error:err.code==='LIMIT_FILE_SIZE'?'Recording must be 20 MB or smaller.':err.message});next()}),async(req,res,next)=>{try{if(!req.file)return res.status(400).json({error:'Choose a recording first.'});const title=String(req.body.title||'My recording').trim().slice(0,120)||'My recording';const kind=req.body.kind==='studio'?'studio':'recording';const url=`/uploads/${path.basename(req.file.filename)}`;const [r]=await db.execute('INSERT INTO music_tracks(user_id,title,source_url,source_type,visibility) VALUES(?,?,?,?,"public")',[req.session.user.id,title,url,kind]);res.status(201).json({id:r.insertId,title,url});}catch(e){next(e)}});
app.post('/api/tracks/:id/share',requireAuth,async(req,res,next)=>{try{const track=(await q('SELECT id,user_id,title,source_url,source_type FROM music_tracks WHERE id=?',[req.params.id]))[0];if(!track||track.user_id!==req.session.user.id)return res.status(404).json({error:'Recording not found.'});const body=String(req.body.body||'').trim();const [r]=await db.execute('INSERT INTO posts(user_id,body,attachment_url,attachment_type) VALUES(?,?,?,"audio")',[req.session.user.id,body||`I just made a new recording: ${track.title}`,track.source_url]);res.status(201).json({post_id:r.insertId});}catch(e){next(e)}});
app.delete('/api/posts/:id', requireAuth, async (req,res,next) => { try { const [r] = await db.execute('DELETE FROM posts WHERE id=? AND user_id=?',[req.params.id,req.session.user.id]); res.status(r.affectedRows ? 200 : 404).json({ok:!!r.affectedRows}); } catch(e) { next(e); } });
app.post('/api/posts/:id/like', requireAuth, async (req,res,next) => {
  try {
    const post = (await q('SELECT id,user_id,visibility FROM posts WHERE id=?',[req.params.id]))[0]; if (!await canSeePost(req.session.user.id,post)) return res.status(404).json({error:'Post not found.'});
    const exists = (await q('SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?',[post.id,req.session.user.id])).length;
    if (exists) await db.execute('DELETE FROM post_likes WHERE post_id=? AND user_id=?',[post.id,req.session.user.id]);
    else { await db.execute('INSERT INTO post_likes(post_id,user_id) VALUES(?,?)',[post.id,req.session.user.id]); await notify(post.user_id,req.session.user.id,'like',`${req.session.user.full_name} liked your post`,post.id); }
    res.json({liked:!exists});
  } catch(e) { next(e); }
});
app.get('/api/posts/:id/comments', requireAuth, async (req,res,next) => { try { const post=(await q('SELECT id,user_id,visibility FROM posts WHERE id=?',[req.params.id]))[0];if(!await canSeePost(req.session.user.id,post))return res.status(404).json({error:'Post not found.'});res.json({comments:await q('SELECT c.*,u.username,u.full_name,u.avatar_url FROM comments c JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.created_at',[req.params.id])}); } catch(e) { next(e); } });
app.post('/api/posts/:id/comments', requireAuth, async (req,res,next) => {
  try { const body=String(req.body.body||'').trim(); if (!body || body.length>1000) return res.status(400).json({error:'Write a comment up to 1,000 characters.'});
    const post=(await q('SELECT user_id,visibility FROM posts WHERE id=?',[req.params.id]))[0]; if(!await canSeePost(req.session.user.id,post)) return res.status(404).json({error:'Post not found.'});
    const [r]=await db.execute('INSERT INTO comments(post_id,user_id,parent_id,body) VALUES(?,?,?,?)',[req.params.id,req.session.user.id,req.body.parent_id||null,body]);
    await notify(post.user_id,req.session.user.id,'comment',`${req.session.user.full_name} commented on your post`,req.params.id); res.status(201).json({id:r.insertId});
  } catch(e) { next(e); }
});
app.delete('/api/comments/:id', requireAuth, async (req,res,next) => { try { const [r]=await db.execute('DELETE FROM comments WHERE id=? AND user_id=?',[req.params.id,req.session.user.id]); res.status(r.affectedRows?200:404).json({ok:!!r.affectedRows}); } catch(e) { next(e); } });

app.get('/api/users/:username', requireAuth, async (req,res,next) => {
  try {
    const user=(await q('SELECT id,username,full_name,bio,avatar_url,cover_url,is_private FROM users WHERE username=?',[req.params.username.toLowerCase()]))[0]; if(!user) return res.status(404).json({error:'Profile not found.'});
    if(await blockedEither(req.session.user.id,user.id)) return res.status(404).json({error:'Profile not found.'});
    const following=(await q('SELECT 1 FROM follows WHERE follower_id=? AND followed_id=?',[req.session.user.id,user.id])).length>0;
    const pending=(await q('SELECT 1 FROM follow_requests WHERE requester_id=? AND target_id=?',[req.session.user.id,user.id])).length>0;
    const [counts,preferences]=await Promise.all([q('SELECT (SELECT COUNT(*) FROM follows WHERE followed_id=?) followers,(SELECT COUNT(*) FROM follows WHERE follower_id=?) following',[user.id,user.id]),q('SELECT category,value FROM user_music_preferences WHERE user_id=?',[user.id])]);
    const visible=await canSeeProfile(req.session.user.id,user);
    const posts=visible?await q('SELECT p.*,(SELECT COUNT(*) FROM post_likes l WHERE l.post_id=p.id) like_count,(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) comment_count FROM posts p WHERE p.user_id=? AND (p.visibility="public" OR ?) ORDER BY p.created_at DESC LIMIT 30',[user.id,following]):[];
    res.json({user:publicUser(user),following,pending,counts:counts[0],preferences:visible?preferences:[],posts});
  } catch(e) { next(e); }
});
app.post('/api/users/:id/follow',requireAuth,async(req,res,next)=>{
  try{const target=(await q('SELECT id,is_private,username FROM users WHERE id=?',[req.params.id]))[0];if(!target||target.id===req.session.user.id)return res.status(400).json({error:'That follow is not available.'});if(await blockedEither(req.session.user.id,target.id))return res.status(403).json({error:'Follow unavailable.'});
    if(target.is_private){await db.execute('INSERT IGNORE INTO follow_requests(requester_id,target_id) VALUES(?,?)',[req.session.user.id,target.id]);await notify(target.id,req.session.user.id,'follow_request',`${req.session.user.full_name} requested to follow you`);return res.json({pending:true});}
    await db.execute('INSERT IGNORE INTO follows(follower_id,followed_id) VALUES(?,?)',[req.session.user.id,target.id]);await notify(target.id,req.session.user.id,'follow',`${req.session.user.full_name} followed you`);res.json({following:true});
  }catch(e){next(e);}
});
app.delete('/api/users/:id/follow',requireAuth,async(req,res,next)=>{try{await db.execute('DELETE FROM follows WHERE follower_id=? AND followed_id=?',[req.session.user.id,req.params.id]);await db.execute('DELETE FROM follow_requests WHERE requester_id=? AND target_id=?',[req.session.user.id,req.params.id]);res.json({following:false});}catch(e){next(e);}});
app.post('/api/users/:id/follow-request/accept',requireAuth,async(req,res,next)=>{try{const id=Number(req.params.id);const conn=await db.getConnection();try{await conn.beginTransaction();const [r]=await conn.execute('DELETE FROM follow_requests WHERE requester_id=? AND target_id=?',[id,req.session.user.id]);if(!r.affectedRows){await conn.rollback();return res.status(404).json({error:'Request not found.'});}await conn.execute('INSERT IGNORE INTO follows(follower_id,followed_id) VALUES(?,?)',[id,req.session.user.id]);await conn.commit();res.json({ok:true});}catch(e){await conn.rollback();throw e;}finally{conn.release();}}catch(e){next(e);}});
app.post('/api/users/:id/block',requireAuth,async(req,res,next)=>{try{if(Number(req.params.id)===Number(req.session.user.id))return res.status(400).json({error:'You cannot block yourself.'});await db.execute('INSERT IGNORE INTO blocked_users(blocker_id,blocked_id) VALUES(?,?)',[req.session.user.id,req.params.id]);await db.execute('DELETE FROM follows WHERE (follower_id=? AND followed_id=?) OR (follower_id=? AND followed_id=?)',[req.session.user.id,req.params.id,req.params.id,req.session.user.id]);res.json({ok:true});}catch(e){next(e);}});

app.get('/api/discover',requireAuth,async(req,res,next)=>{
  try{const users=await q(`SELECT u.id,u.username,u.full_name,u.bio,u.avatar_url,COUNT(*) shared, GROUP_CONCAT(CONCAT(p.category,':',p.value) ORDER BY p.category,p.value SEPARATOR '|') reasons FROM user_music_preferences mine JOIN user_music_preferences p ON p.category=mine.category AND LOWER(p.value)=LOWER(mine.value) JOIN users u ON u.id=p.user_id WHERE mine.user_id=? AND u.id<>? AND u.discoverable=1 AND NOT EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.followed_id=u.id) AND NOT EXISTS(SELECT 1 FROM blocked_users b WHERE (b.blocker_id=? AND b.blocked_id=u.id) OR (b.blocker_id=u.id AND b.blocked_id=?)) GROUP BY u.id ORDER BY shared DESC,u.username LIMIT 40`,[req.session.user.id,req.session.user.id,req.session.user.id,req.session.user.id,req.session.user.id]);
    const trending=await q('SELECT category,value,COUNT(*) listeners FROM user_music_preferences GROUP BY category,value ORDER BY listeners DESC,value LIMIT 12');res.json({people:users.map(u=>({...u,shared_interests:u.reasons?u.reasons.split('|').map(x=>{const [category,...v]=x.split(':');return{category,value:v.join(':')}}):[]})),trending});
  }catch(e){next(e);}
});
app.get('/api/search',requireAuth,async(req,res,next)=>{
  try{const term=String(req.query.q||'').trim().slice(0,80);if(term.length<2)return res.json({users:[],posts:[],communities:[],playlists:[]});const like=`%${term}%`;const [users,posts,communities,playlists]=await Promise.all([q('SELECT id,username,full_name,bio,avatar_url FROM users WHERE (username LIKE ? OR full_name LIKE ?) AND discoverable=1 AND id<>? LIMIT 12',[like,like,req.session.user.id]),q('SELECT p.id,p.body,p.created_at,u.username,u.full_name FROM posts p JOIN users u ON u.id=p.user_id WHERE u.is_private=0 AND p.visibility="public" AND p.body LIKE ? ORDER BY p.created_at DESC LIMIT 12',[like]),q('SELECT id,name,slug,description,is_private FROM communities WHERE is_private=0 AND (name LIKE ? OR description LIKE ?) LIMIT 12',[like,like]),q('SELECT p.id,p.name,p.description,u.username FROM playlists p JOIN users u ON u.id=p.user_id WHERE p.visibility="public" AND p.name LIKE ? LIMIT 12',[like])]);res.json({users,posts,communities,playlists});}catch(e){next(e);}
});

app.get('/api/communities',requireAuth,async(req,res,next)=>{try{res.json({communities:await q('SELECT c.*,u.username owner,(SELECT COUNT(*) FROM community_members m WHERE m.community_id=c.id AND m.status="member") member_count,cm.status membership FROM communities c JOIN users u ON u.id=c.owner_id LEFT JOIN community_members cm ON cm.community_id=c.id AND cm.user_id=? ORDER BY c.created_at DESC LIMIT 100',[req.session.user.id])});}catch(e){next(e);}});
app.post('/api/communities',requireAuth,async(req,res,next)=>{try{const name=String(req.body.name||'').trim(),description=String(req.body.description||'').trim();if(name.length<3||name.length>80||description.length>500)return res.status(400).json({error:'Add a community name and a description under 500 characters.'});const slug=name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,80)+'-'+crypto.randomBytes(3).toString('hex');const [r]=await db.execute('INSERT INTO communities(name,slug,description,is_private,owner_id) VALUES(?,?,?,?,?)',[name,slug,description,!!req.body.is_private,req.session.user.id]);await db.execute('INSERT INTO community_members(community_id,user_id,status) VALUES(?,?,"member")',[r.insertId,req.session.user.id]);res.status(201).json({id:r.insertId,slug});}catch(e){if(e.code==='ER_DUP_ENTRY')return res.status(409).json({error:'A community with that name already exists.'});next(e);}});
app.post('/api/communities/:id/join',requireAuth,async(req,res,next)=>{try{const c=(await q('SELECT is_private,owner_id FROM communities WHERE id=?',[req.params.id]))[0];if(!c)return res.status(404).json({error:'Community not found.'});const status=c.is_private?'pending':'member';await db.execute('INSERT INTO community_members(community_id,user_id,status) VALUES(?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status)',[req.params.id,req.session.user.id,status]);res.json({status});}catch(e){next(e);}});
app.get('/api/communities/:id',requireAuth,async(req,res,next)=>{try{const c=(await q('SELECT c.*,u.username owner FROM communities c JOIN users u ON u.id=c.owner_id WHERE c.id=?',[req.params.id]))[0];if(!c)return res.status(404).json({error:'Community not found.'});const m=(await q('SELECT status FROM community_members WHERE community_id=? AND user_id=?',[c.id,req.session.user.id]))[0];if(c.is_private&&(!m||m.status!=='member'))return res.status(403).json({error:'This community is private.'});const posts=await q('SELECT p.*,u.username,u.full_name FROM community_posts p JOIN users u ON u.id=p.user_id WHERE p.community_id=? ORDER BY p.created_at DESC LIMIT 60',[c.id]);res.json({community:c,membership:m?.status||null,posts});}catch(e){next(e);}});
app.get('/api/communities/:id',requireAuth,async(req,res,next)=>{try{const c=(await q('SELECT c.*,u.username owner FROM communities c JOIN users u ON u.id=c.owner_id WHERE c.id=?',[req.params.id]))[0];if(!c)return res.status(404).json({error:'Community not found.'});const m=(await q('SELECT status FROM community_members WHERE community_id=? AND user_id=?',[c.id,req.session.user.id]))[0];if(c.is_private&&(!m||m.status!=='member'))return res.status(403).json({error:'This community is private.'});const posts=await q('SELECT p.*,u.username,u.full_name,(SELECT COUNT(*) FROM community_post_likes l WHERE l.community_post_id=p.id) like_count,(SELECT COUNT(*) FROM community_post_comments x WHERE x.community_post_id=p.id) comment_count,EXISTS(SELECT 1 FROM community_post_likes mine WHERE mine.community_post_id=p.id AND mine.user_id=?) liked FROM community_posts p JOIN users u ON u.id=p.user_id WHERE p.community_id=? ORDER BY p.created_at DESC LIMIT 60',[req.session.user.id,c.id]);res.json({community:c,membership:m?.status||null,is_owner:c.owner_id===req.session.user.id,posts});}catch(e){next(e);}});
app.post('/api/communities/:id/posts',requireAuth,async(req,res,next)=>{try{const m=(await q('SELECT status FROM community_members WHERE community_id=? AND user_id=?',[req.params.id,req.session.user.id]))[0];if(!m||m.status!=='member')return res.status(403).json({error:'Join this community to post.'});const body=String(req.body.body||'').trim();if(!body||body.length>3000)return res.status(400).json({error:'Write a post under 3,000 characters.'});const [r]=await db.execute('INSERT INTO community_posts(community_id,user_id,body) VALUES(?,?,?)',[req.params.id,req.session.user.id,body]);res.status(201).json({id:r.insertId});}catch(e){next(e);}});
app.post('/api/communities/:id/posts/:postId/like',requireAuth,async(req,res,next)=>{try{const membership=(await q('SELECT status FROM community_members WHERE community_id=? AND user_id=?',[req.params.id,req.session.user.id]))[0];if(!membership||membership.status!=='member')return res.status(403).json({error:'Join the community to react.'});const post=(await q('SELECT id FROM community_posts WHERE id=? AND community_id=?',[req.params.postId,req.params.id]))[0];if(!post)return res.status(404).json({error:'Post not found.'});const exists=(await q('SELECT 1 FROM community_post_likes WHERE community_post_id=? AND user_id=?',[post.id,req.session.user.id])).length;if(exists)await db.execute('DELETE FROM community_post_likes WHERE community_post_id=? AND user_id=?',[post.id,req.session.user.id]);else await db.execute('INSERT INTO community_post_likes(community_post_id,user_id) VALUES(?,?)',[post.id,req.session.user.id]);res.json({liked:!exists});}catch(e){next(e);}});
app.get('/api/communities/:id/posts/:postId/comments',requireAuth,async(req,res,next)=>{try{const m=(await q('SELECT status FROM community_members WHERE community_id=? AND user_id=?',[req.params.id,req.session.user.id]))[0];if(!m||m.status!=='member')return res.status(403).json({error:'Join the community to view its discussions.'});const post=(await q('SELECT id FROM community_posts WHERE id=? AND community_id=?',[req.params.postId,req.params.id]))[0];if(!post)return res.status(404).json({error:'Post not found.'});res.json({comments:await q('SELECT c.*,u.username,u.full_name FROM community_post_comments c JOIN users u ON u.id=c.user_id WHERE c.community_post_id=? ORDER BY c.created_at',[req.params.postId])})}catch(e){next(e)}});
app.post('/api/communities/:id/posts/:postId/comments',requireAuth,async(req,res,next)=>{try{const m=(await q('SELECT status FROM community_members WHERE community_id=? AND user_id=?',[req.params.id,req.session.user.id]))[0];if(!m||m.status!=='member')return res.status(403).json({error:'Join the community to comment.'});const post=(await q('SELECT id FROM community_posts WHERE id=? AND community_id=?',[req.params.postId,req.params.id]))[0];if(!post)return res.status(404).json({error:'Post not found.'});if(req.body.parent_id&&(await q('SELECT id FROM community_post_comments WHERE id=? AND community_post_id=?',[req.body.parent_id,req.params.postId])).length===0)return res.status(400).json({error:'Reply to a comment in this post.'});const body=String(req.body.body||'').trim();if(!body||body.length>1000)return res.status(400).json({error:'Write a comment up to 1,000 characters.'});const [r]=await db.execute('INSERT INTO community_post_comments(community_post_id,user_id,parent_id,body) VALUES(?,?,?,?)',[req.params.postId,req.session.user.id,req.body.parent_id||null,body]);res.status(201).json({id:r.insertId})}catch(e){next(e)}});
app.get('/api/communities/:id/requests',requireAuth,async(req,res,next)=>{try{const owner=(await q('SELECT owner_id FROM communities WHERE id=?',[req.params.id]))[0];if(!owner)return res.status(404).json({error:'Community not found.'});if(owner.owner_id!==req.session.user.id)return res.status(403).json({error:'Only the community host can review requests.'});res.json({requests:await q('SELECT u.id,u.username,u.full_name FROM community_members m JOIN users u ON u.id=m.user_id WHERE m.community_id=? AND m.status="pending"',[req.params.id])})}catch(e){next(e)}});
app.post('/api/communities/:id/requests/:userId/:decision',requireAuth,async(req,res,next)=>{try{const owner=(await q('SELECT owner_id FROM communities WHERE id=?',[req.params.id]))[0];if(!owner||owner.owner_id!==req.session.user.id)return res.status(403).json({error:'Only the community host can review requests.'});if(!['accept','decline'].includes(req.params.decision))return res.status(400).json({error:'Choose accept or decline.'});if(req.params.decision==='accept')await db.execute('UPDATE community_members SET status="member" WHERE community_id=? AND user_id=? AND status="pending"',[req.params.id,req.params.userId]);else await db.execute('DELETE FROM community_members WHERE community_id=? AND user_id=? AND status="pending"',[req.params.id,req.params.userId]);res.json({ok:true})}catch(e){next(e)}});

app.get('/api/discussions',requireAuth,async(req,res,next)=>{try{res.json({discussions:await q('SELECT d.*,u.username,u.full_name,(SELECT COUNT(*) FROM poll_votes v JOIN polls p ON p.id=v.poll_id WHERE p.discussion_id=d.id) votes,(SELECT COUNT(*) FROM discussion_likes l WHERE l.discussion_id=d.id) like_count,(SELECT COUNT(*) FROM discussion_comments c WHERE c.discussion_id=d.id) comment_count,EXISTS(SELECT 1 FROM discussion_likes mine WHERE mine.discussion_id=d.id AND mine.user_id=?) liked FROM discussions d JOIN users u ON u.id=d.user_id ORDER BY d.created_at DESC LIMIT 60',[req.session.user.id])});}catch(e){next(e);}});
app.post('/api/discussions/:id/like',requireAuth,async(req,res,next)=>{try{const exists=(await q('SELECT 1 FROM discussion_likes WHERE discussion_id=? AND user_id=?',[req.params.id,req.session.user.id])).length;if(exists)await db.execute('DELETE FROM discussion_likes WHERE discussion_id=? AND user_id=?',[req.params.id,req.session.user.id]);else await db.execute('INSERT INTO discussion_likes(discussion_id,user_id) VALUES(?,?)',[req.params.id,req.session.user.id]);res.json({liked:!exists})}catch(e){if(e.code==='ER_NO_REFERENCED_ROW_2')return res.status(404).json({error:'Discussion not found.'});next(e)}});
app.get('/api/discussions/:id/comments',requireAuth,async(req,res,next)=>{try{res.json({comments:await q('SELECT c.*,u.username,u.full_name FROM discussion_comments c JOIN users u ON u.id=c.user_id WHERE c.discussion_id=? ORDER BY c.created_at',[req.params.id])})}catch(e){next(e)}});
app.post('/api/discussions/:id/comments',requireAuth,async(req,res,next)=>{try{if(req.body.parent_id&&(await q('SELECT id FROM discussion_comments WHERE id=? AND discussion_id=?',[req.body.parent_id,req.params.id])).length===0)return res.status(400).json({error:'Reply to a comment in this discussion.'});const body=String(req.body.body||'').trim();if(!body||body.length>1000)return res.status(400).json({error:'Write a comment up to 1,000 characters.'});const [r]=await db.execute('INSERT INTO discussion_comments(discussion_id,user_id,parent_id,body) VALUES(?,?,?,?)',[req.params.id,req.session.user.id,req.body.parent_id||null,body]);res.status(201).json({id:r.insertId})}catch(e){if(e.code==='ER_NO_REFERENCED_ROW_2')return res.status(404).json({error:'Discussion not found.'});next(e)}});
app.post('/api/discussions',requireAuth,async(req,res,next)=>{try{const title=String(req.body.title||'').trim(),body=String(req.body.body||'').trim();if(title.length<3||title.length>180||body.length>3000)return res.status(400).json({error:'Add a discussion title and body.'});const conn=await db.getConnection();try{await conn.beginTransaction();const [d]=await conn.execute('INSERT INTO discussions(user_id,title,body) VALUES(?,?,?)',[req.session.user.id,title,body]);if(Array.isArray(req.body.options)&&req.body.options.length>=2){const [p]=await conn.execute('INSERT INTO polls(discussion_id) VALUES(?)',[d.insertId]);for(const label of [...new Set(req.body.options.map(x=>String(x).trim()).filter(Boolean))].slice(0,6))await conn.execute('INSERT INTO poll_options(poll_id,label) VALUES(?,?)',[p.insertId,label.slice(0,120)]);}await conn.commit();res.status(201).json({id:d.insertId});}catch(e){await conn.rollback();throw e;}finally{conn.release();}}catch(e){next(e);}});
app.post('/api/discussions/:id/vote',requireAuth,async(req,res,next)=>{try{const poll=(await q('SELECT id FROM polls WHERE discussion_id=?',[req.params.id]))[0];if(!poll)return res.status(404).json({error:'Poll not found.'});await db.execute('INSERT INTO poll_votes(poll_id,option_id,user_id) VALUES(?,?,?)',[poll.id,req.body.option_id,req.session.user.id]);res.json({ok:true});}catch(e){if(e.code==='ER_DUP_ENTRY')return res.status(409).json({error:'You have already voted in this poll.'});next(e);}});
app.get('/api/discussions/:id/poll',requireAuth,async(req,res,next)=>{try{const p=(await q('SELECT id FROM polls WHERE discussion_id=?',[req.params.id]))[0];if(!p)return res.json({options:[]});res.json({options:await q('SELECT o.id,o.label,COUNT(v.user_id) votes,EXISTS(SELECT 1 FROM poll_votes mine WHERE mine.poll_id=o.poll_id AND mine.user_id=?) voted FROM poll_options o LEFT JOIN poll_votes v ON v.option_id=o.id WHERE o.poll_id=? GROUP BY o.id ORDER BY o.id',[req.session.user.id,p.id])});}catch(e){next(e);}});

app.get('/api/playlists',requireAuth,async(req,res,next)=>{try{res.json({playlists:await q('SELECT p.*,u.username,(SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id=p.id) track_count FROM playlists p JOIN users u ON u.id=p.user_id WHERE p.visibility="public" OR p.user_id=? ORDER BY p.created_at DESC LIMIT 80',[req.session.user.id])});}catch(e){next(e);}});
app.post('/api/playlists',requireAuth,async(req,res,next)=>{try{const name=String(req.body.name||'').trim();if(!name||name.length>100)return res.status(400).json({error:'Give your playlist a name under 100 characters.'});const [r]=await db.execute('INSERT INTO playlists(user_id,name,description,visibility) VALUES(?,?,?,?)',[req.session.user.id,name,String(req.body.description||'').slice(0,500),req.body.visibility==='private'?'private':'public']);res.status(201).json({id:r.insertId});}catch(e){next(e);}});
app.post('/api/playlists/:id/tracks',requireAuth,async(req,res,next)=>{try{const id=Number(req.params.id),pl=(await q('SELECT id FROM playlists WHERE id=? AND user_id=?',[id,req.session.user.id]))[0];if(!pl)return res.status(404).json({error:'Playlist not found.'});const title=String(req.body.title||'').trim(),url=String(req.body.source_url||'').trim();if(!title||!/^https:\/\//i.test(url))return res.status(400).json({error:'Add a track title and a secure https music link.'});const [t]=await db.execute('INSERT INTO music_tracks(user_id,title,artist,source_url,source_type,visibility) VALUES(?,?,?,?,"external","public")',[req.session.user.id,title,String(req.body.artist||'').slice(0,120),url]);await db.execute('INSERT INTO playlist_tracks(playlist_id,track_id,position) VALUES(?,?,(SELECT COALESCE(MAX(position),0)+1 FROM (SELECT position FROM playlist_tracks WHERE playlist_id=?) x))',[id,t.insertId,id]);res.status(201).json({id:t.insertId});}catch(e){next(e);}});
app.get('/api/playlists/:id/tracks',requireAuth,async(req,res,next)=>{try{const p=(await q('SELECT id,user_id,visibility FROM playlists WHERE id=?',[req.params.id]))[0];if(!p||p.visibility==='private'&&p.user_id!==req.session.user.id)return res.status(404).json({error:'Playlist not found.'});res.json({tracks:await q('SELECT t.*,pt.position FROM playlist_tracks pt JOIN music_tracks t ON t.id=pt.track_id WHERE pt.playlist_id=? ORDER BY pt.position',[p.id])});}catch(e){next(e);}});

app.get('/api/notifications',requireAuth,async(req,res,next)=>{try{res.json({notifications:await q('SELECT n.*,u.username actor_username,u.full_name actor_name,u.avatar_url FROM notifications n LEFT JOIN users u ON u.id=n.actor_id WHERE n.user_id=? ORDER BY n.created_at DESC LIMIT 100',[req.session.user.id])});}catch(e){next(e);}});
app.post('/api/notifications/read',requireAuth,async(req,res,next)=>{try{await db.execute('UPDATE notifications SET read_at=NOW() WHERE user_id=? AND read_at IS NULL',[req.session.user.id]);res.json({ok:true});}catch(e){next(e);}});
app.get('/api/theme',requireAuth,async(req,res,next)=>{try{let t=(await q('SELECT theme,accent FROM user_themes WHERE user_id=?',[req.session.user.id]))[0];if(!t)t={theme:'nocturne',accent:'#c3fa65'};res.json(t)}catch(e){next(e)}});
app.put('/api/theme',requireAuth,async(req,res,next)=>{try{const accent=String(req.body.accent||'#c3fa65'),theme=req.body.theme;if(!/^#[0-9a-fA-F]{6}$/.test(accent)||theme!==undefined&&!['nocturne','daybreak'].includes(theme))return res.status(400).json({error:'Choose a valid theme and accent colour.'});await db.execute('INSERT INTO user_themes(user_id,theme,accent) VALUES(?,?,?) ON DUPLICATE KEY UPDATE theme=IF(?,VALUES(theme),theme),accent=VALUES(accent)',[req.session.user.id,theme||'nocturne',accent,theme?1:0]);res.json({ok:true,accent,theme:theme||null})}catch(e){next(e)}});
app.get('/api/messages/:username',requireAuth,async(req,res,next)=>{try{const target=(await q('SELECT id,username,full_name FROM users WHERE username=?',[req.params.username.toLowerCase()]))[0];if(!target)return res.status(404).json({error:'User not found.'});if(await blockedEither(req.session.user.id,target.id))return res.status(403).json({error:'Messaging is unavailable.'});const settings=(await q('SELECT message_policy FROM users WHERE id=?',[target.id]))[0];const follows=(await q('SELECT 1 FROM follows WHERE follower_id=? AND followed_id=?',[req.session.user.id,target.id])).length;if(settings.message_policy==='nobody'||settings.message_policy==='following'&&!follows&&target.id!==req.session.user.id)return res.status(403).json({error:'This person only receives messages from people they follow.'});const messages=await q('SELECT id,sender_id,recipient_id,body,created_at FROM messages WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?) ORDER BY created_at LIMIT 200',[req.session.user.id,target.id,target.id,req.session.user.id]);await db.execute('UPDATE messages SET read_at=NOW() WHERE sender_id=? AND recipient_id=? AND read_at IS NULL',[target.id,req.session.user.id]);res.json({user:target,messages});}catch(e){next(e);}});
app.post('/api/messages/:username',requireAuth,async(req,res,next)=>{try{const target=(await q('SELECT id,username,message_policy FROM users WHERE username=?',[req.params.username.toLowerCase()]))[0];if(!target)return res.status(404).json({error:'User not found.'});if(await blockedEither(req.session.user.id,target.id))return res.status(403).json({error:'Messaging is unavailable.'});const follows=(await q('SELECT 1 FROM follows WHERE follower_id=? AND followed_id=?',[req.session.user.id,target.id])).length;if(target.message_policy==='nobody'||target.message_policy==='following'&&!follows)return res.status(403).json({error:'This person only receives messages from people they follow.'});const body=String(req.body.body||'').trim();if(!body||body.length>2000)return res.status(400).json({error:'Write a message up to 2,000 characters.'});const [r]=await db.execute('INSERT INTO messages(sender_id,recipient_id,body) VALUES(?,?,?)',[req.session.user.id,target.id,body]);const msg=(await q('SELECT * FROM messages WHERE id=?',[r.insertId]))[0];io.to(`user:${target.id}`).emit('message',msg);await notify(target.id,req.session.user.id,'message',`New message from ${req.session.user.full_name}`);res.status(201).json({message:msg});}catch(e){next(e);}});

app.get('/api/parties',requireAuth,async(req,res,next)=>{try{res.json({parties:await q('SELECT p.id,p.host_id,p.title,p.description,p.visibility,p.created_at,u.username host,(SELECT COUNT(*) FROM party_participants m WHERE m.party_id=p.id AND m.status="joined") participants FROM music_parties p JOIN users u ON u.id=p.host_id WHERE p.ended_at IS NULL AND (p.visibility="public" OR p.host_id=? OR EXISTS(SELECT 1 FROM party_participants x WHERE x.party_id=p.id AND x.user_id=? AND x.status="joined")) ORDER BY p.created_at DESC LIMIT 50',[req.session.user.id,req.session.user.id])});}catch(e){next(e);}});
app.post('/api/parties',requireAuth,async(req,res,next)=>{try{const title=String(req.body.title||'').trim();if(title.length<3||title.length>120)return res.status(400).json({error:'Party title must be 3–120 characters.'});const [r]=await db.execute('INSERT INTO music_parties(host_id,title,description,visibility,invite_code) VALUES(?,?,?,?,?)',[req.session.user.id,title,String(req.body.description||'').slice(0,500),req.body.visibility==='private'?'private':'public',crypto.randomBytes(16).toString('hex')]);await db.execute('INSERT INTO party_participants(party_id,user_id,status) VALUES(?,?,"joined")',[r.insertId,req.session.user.id]);res.status(201).json({id:r.insertId});}catch(e){next(e);}});
app.post('/api/parties/:id/join',requireAuth,async(req,res,next)=>{try{const party=(await q('SELECT id,visibility FROM music_parties WHERE id=? AND ended_at IS NULL',[req.params.id]))[0];if(!party)return res.status(404).json({error:'Party not found.'});if(party.visibility==='private'){const code=String(req.body.invite_code||'');const matches=await q('SELECT id FROM music_parties WHERE id=? AND invite_code=?',[party.id,code]);if(!matches.length)return res.status(403).json({error:'A valid invitation is required.'});}await db.execute('INSERT IGNORE INTO party_participants(party_id,user_id,status) VALUES(?,?,"joined")',[party.id,req.session.user.id]);res.json({joined:true});}catch(e){next(e);}});
app.post('/api/parties/:id/end',requireAuth,async(req,res,next)=>{try{const [r]=await db.execute('UPDATE music_parties SET ended_at=NOW() WHERE id=? AND host_id=? AND ended_at IS NULL',[req.params.id,req.session.user.id]);io.to(`party:${req.params.id}`).emit('party-ended');res.status(r.affectedRows?200:404).json({ended:!!r.affectedRows});}catch(e){next(e);}});
app.get('/api/parties/:id',requireAuth,async(req,res,next)=>{try{const party=(await q('SELECT p.id,p.host_id,p.title,p.description,p.visibility,p.ended_at,u.username host FROM music_parties p JOIN users u ON u.id=p.host_id WHERE p.id=?',[req.params.id]))[0];if(!party)return res.status(404).json({error:'Party not found.'});const joined=(await q('SELECT status FROM party_participants WHERE party_id=? AND user_id=?',[party.id,req.session.user.id]))[0];if(party.visibility==='private'&&party.host_id!==req.session.user.id&&(!joined||joined.status!=='joined'))return res.status(403).json({error:'This party is private.'});const people=await q('SELECT u.id,u.username,u.full_name FROM party_participants m JOIN users u ON u.id=m.user_id WHERE m.party_id=? AND m.status="joined"',[party.id]);res.json({party,participants:people,invite_code:party.host_id===req.session.user.id?(await q('SELECT invite_code FROM music_parties WHERE id=?',[party.id]))[0].invite_code:null});}catch(e){next(e);}});

io.use((socket,next)=>sessionMiddleware(socket.request,{},next));
io.use((socket,next)=>socket.request.session?.user?next():next(new Error('Authentication required')));
io.on('connection',socket=>{
  const user=socket.request.session.user; socket.join(`user:${user.id}`);
  socket.on('party:join',async({partyId,inviteCode}={})=>{try{const p=(await q('SELECT visibility,host_id FROM music_parties WHERE id=? AND ended_at IS NULL',[partyId]))[0];if(!p)return;const member=(await q('SELECT status FROM party_participants WHERE party_id=? AND user_id=?',[partyId,user.id]))[0];if(p.visibility==='private'&&p.host_id!==user.id&&(!member||member.status!=='joined'))return;if(p.visibility==='private'&&inviteCode){const valid=await q('SELECT id FROM music_parties WHERE id=? AND invite_code=?',[partyId,inviteCode]);if(!valid.length)return;}socket.join(`party:${partyId}`);socket.to(`party:${partyId}`).emit('party:system',{text:`${user.full_name} joined the room`});}catch{}});
  socket.on('party:chat',async({partyId,body}={})=>{try{body=String(body||'').trim();if(!body||body.length>500)return;const m=(await q('SELECT status FROM party_participants WHERE party_id=? AND user_id=?',[partyId,user.id]))[0];if(!m||m.status!=='joined')return;const data={user:user.username,name:user.full_name,body,at:new Date().toISOString()};io.to(`party:${partyId}`).emit('party:chat',data);}catch{}});
});

app.use('/api', (err, _req, res, _next) => { console.error(err); res.status(500).json({error: process.env.NODE_ENV==='production'?'Something went wrong.':'Server error. Check that MySQL is running and the database is initialized.'}); });
app.get('*',(_req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
server.listen(port,()=>console.log(`GANI is ready at http://localhost:${port}`));
