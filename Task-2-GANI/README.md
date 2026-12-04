# GANI — Find your frequency

GANI is a music-first social networking project built with HTML, CSS, vanilla JavaScript, Express, MySQL, sessions, and Socket.IO. It uses a dark, music-inspired responsive layout and a taste-match discovery flow based on actual overlapping interests.

## What is included

- Account registration and sign-in with bcrypt password hashes and MySQL-backed sessions.
- Profiles, music interests, public/private account settings, follow requests, follows, blocks, and message preferences.
- Social feed with public/follower posts, music links, likes, comments, and owner-only deletion.
- Music-based discovery with shared genres, artists, songs, albums, or languages shown as the match reason. No compatibility scores are fabricated.
- Communities with public/private membership, community posts, music discussions, polls with one vote per account, playlists, and track links.
- Search for discoverable users, public posts, communities, and public playlists.
- Realtime direct messages and party chat through authenticated Socket.IO sessions.
- Public/private music parties, host end controls, party invite codes, and participant chat.
- Browser-generated instrument tones, a tempo-controlled loop, microphone recording, playback, server-side recording saves, and sharing recordings as playable feed posts.
- Theme and accent preferences stored in MySQL.

New accounts start private and hidden from discovery. People can open up their profile and discovery settings when they choose; messaging defaults to people they follow.

The service does not retrieve or redistribute music from streaming platforms. External links open at their original source. Browser recordings are limited to 20 MB each and are stored in `uploads/`.

## Requirements

- Node.js 18 or newer and npm.
- MySQL 8 (or a compatible MySQL server) with permission to create the configured database and tables.
- A modern browser. Microphone recording requires HTTPS or `localhost` and the user's microphone permission.

## Setup

1. Copy `.env.example` to `.env`.
2. Set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` to your local MySQL details. The database name may contain only letters, numbers, and underscores.
3. Replace `SESSION_SECRET` with a long, random secret. Keep `.env` private; it is ignored by Git.
4. Install packages and initialize the schema:

   ```sh
   npm install
   npm run db:init
   ```

5. Start the app:

   ```sh
   npm start
   ```

6. Open [http://localhost:3000](http://localhost:3000) (or the port set in `.env`). For development, `npm run dev` restarts the server when files change.

`database/schema.sql` creates the normalized application tables. The database initializer applies the configured database name safely. The session store creates its own sessions table on server startup.

## Useful project map

```text
GANI/
  config/db.js             MySQL connection pool
  database/schema.sql      Application schema
  database/init.js         Database initialization command
  middleware/auth.js       Protected API route helper
  public/index.html        App shell
  public/css/app.css       Responsive visual system
  public/js/app.js         Vanilla JavaScript client and interactions
  uploads/                 Saved user recordings (ignored by Git)
  server.js                Express API and Socket.IO server
  .env.example             Local configuration template
```

## Notes and limitations

- Use legal music sources and share tracks through their official links. A link is not treated as a playable file; only recordings stored by GANI are played in the feed.
- Karaoke lets the user add their own lyrics/cues and record their performance. It does not scrape lyrics or provide licensed synchronized lyrics.
- Messaging and notifications are stored in MySQL; party chat is realtime. The first version has simple user-to-user messaging rather than group DMs.
- Private account feeds and profiles require an approved follow. Private community requests are reviewed by the community host on its page.
- Party invite codes can be shared by the host. A guest enters the party number and code on the Music Parties page.
- Profile/cover images are set with secure HTTPS image URLs. Image file uploads, avatar cropping, and cloud object storage are not included.
- Apply production deployment behind HTTPS and replace the development session secret before exposing the app beyond localhost.

## Manual smoke-check list

1. Register a new account, sign out, and sign back in.
2. Add genres/artists under Settings and check Discover for a listener with a shared interest.
3. Create a post, like it, add a comment, and try deleting it from the owning account.
4. Create a community and a discussion poll, then vote once.
5. Create a public playlist and add an external HTTPS track link.
6. Create a public party in two signed-in browser sessions and exchange chat messages.
7. Open Music Studio, play pads, start/stop the loop, record using the microphone, save, and confirm the recording appears in the feed.
8. Check private profile visibility, follow requests, message privacy, and theme persistence.
