
const express = require('express');
const app = express();
const bcrypt = require('bcrypt');
const session = require('express-session');
const db = require('./db');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const uploadDirectory = path.join(__dirname, 'public', 'uploads');
fs.mkdirSync(uploadDirectory, { recursive: true });

const storage = multer.diskStorage({
    destination: (req, file, callback) => callback(null, uploadDirectory),
    filename: (req, file, callback) => {
        const extension = path.extname(file.originalname).toLowerCase();
        callback(null, `product-${Date.now()}-${Math.round(Math.random() * 1e9)}${extension}`);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowedTypes.includes(file.mimetype)) {
            return callback(new Error('Only JPG, PNG and WEBP images are allowed.'));
        }
        callback(null, true);
    }
});

// =====================================
// 1. MIDDLEWARE
// =====================================

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

app.use(session({
    secret: process.env.SESSION_SECRET || 'campusloop-development-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        maxAge: 1000 * 60 * 60,
        sameSite: 'lax'
    }
}));

// Check whether user is logged in
function requireLogin(req, res, next) {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({
            message: 'Please log in first'
        });
    }

    next();
}

// Check whether user is logged in as seller
function requireSeller(req, res, next) {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({
            message: 'Please log in first'
        });
    }

    if (req.session.role !== 'seller') {
        return res.status(403).json({
            message: 'Seller access required'
        });
    }

    next();
}

// =====================================
// 2. GET ALL PRODUCTS
// =====================================

app.get('/products', async (req, res) => {
    try {
        const [products] = await db.query(
            `SELECT products.*, users.name AS seller_name
             FROM products
             JOIN users ON products.seller_id = users.id
             ORDER BY products.created_at DESC`
        );

        res.json(products);

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to fetch products'
        });
    }
});

// =====================================
// 3. GET ONE PRODUCT
// =====================================

app.get('/products/:id', async (req, res) => {
    try {
        const [products] = await db.query(
            `SELECT products.*, users.name AS seller_name
             FROM products
             JOIN users ON products.seller_id = users.id
             WHERE products.id = ?`,
            [req.params.id]
        );

        if (products.length === 0) {
            return res.status(404).json({
                message: 'Product not found'
            });
        }

        res.json(products[0]);

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to fetch product'
        });
    }
});

// =====================================
// 4. GET SELLER'S PRODUCTS
// =====================================

app.get('/users/:id/products', async (req, res) => {
    try {
        const sellerId = req.params.id;

        const [products] = await db.query(
            `SELECT id, name, price, category, image_url,
                    condition_status, status
             FROM products
             WHERE seller_id = ?`,
            [sellerId]
        );

        res.json(products);

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to fetch seller products'
        });
    }
});

// =====================================
// 5. ADD PRODUCT (SELLER ONLY)
// =====================================

app.post('/products', requireSeller, upload.single('image'), async (req, res) => {
    try {
        const {
            name,
            description,
            price,
            category,
            condition_status
        } = req.body;
        const imageUrl = req.file ? `/uploads/${req.file.filename}` : null;

        if (!name || !price || !category ||
            !['new', 'like_new', 'used'].includes(condition_status)) {
            return res.status(400).json({
                message: 'Please provide valid product details'
            });
        }

        if (!Number.isFinite(Number(price)) || Number(price) <= 0) {
            return res.status(400).json({
                message: 'Please enter a valid price'
            });
        }

        const [result] = await db.query(
            `INSERT INTO products
             (name, description, price, category,
              condition_status, seller_id, image_url)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                name,
                description || '',
                price,
                category,
                condition_status,
                req.session.userId,
                imageUrl
            ]
        );

        res.status(201).json({
            message: 'Product added successfully!',
            productId: result.insertId
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to add product'
        });
    }
});

// =====================================
// 6. EDIT PRODUCT (SELLER ONLY)
// =====================================

app.put('/products/:id', requireSeller, upload.single('image'), async (req, res) => {
    try {
        const {
            name,
            description,
            price,
            category,
            condition_status
        } = req.body;
        const imageUrl = req.file ? `/uploads/${req.file.filename}` : null;

        if (!name || !price || !category ||
            !['new', 'like_new', 'used'].includes(condition_status) ||
            !Number.isFinite(Number(price)) ||
            Number(price) <= 0) {
            return res.status(400).json({
                message: 'Please provide valid product details'
            });
        }

        const [result] = await db.query(
            `UPDATE products
             SET name = ?, description = ?, price = ?,
                 category = ?, condition_status = ?,
                 image_url = COALESCE(?, image_url)
             WHERE id = ? AND seller_id = ?`,
            [
                name,
                description || '',
                price,
                category,
                condition_status,
                imageUrl,
                req.params.id,
                req.session.userId
            ]
        );

        if (result.affectedRows === 0) {
            const [existing] = await db.query(
                'SELECT id FROM products WHERE id = ? AND seller_id = ?',
                [req.params.id, req.session.userId]
            );

            if (existing.length === 0) {
                return res.status(404).json({
                    message: 'Product not found or not owned by you'
                });
            }
        }

        res.json({
            message: 'Product updated successfully!'
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to update product'
        });
    }
});

// =====================================
// 7. DELETE PRODUCT (SELLER ONLY)
// =====================================

app.delete('/products/:id', requireSeller, async (req, res) => {
    try {
        const [result] = await db.query(
            `DELETE FROM products
             WHERE id = ? AND seller_id = ?`,
            [req.params.id, req.session.userId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: 'Product not found or not owned by you'
            });
        }

        res.json({
            message: 'Product deleted successfully!'
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to delete product'
        });
    }
});

// =====================================
// 8. REGISTER
// =====================================

app.post('/register', async (req, res) => {
    try {
        const { name, email, password } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({
                message: 'All fields are required'
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                message: 'Password must be at least 8 characters'
            });
        }

        const [existingUser] = await db.query(
            'SELECT id FROM users WHERE email = ?',
            [email]
        );

        if (existingUser.length > 0) {
            return res.status(409).json({
                message: 'Email already registered'
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const [result] = await db.query(
            `INSERT INTO users (name, email, password)
             VALUES (?, ?, ?)`,
            [name, email, hashedPassword]
        );

        await db.query(
            `INSERT INTO user_roles (user_id, role)
             VALUES (?, 'buyer')`,
            [result.insertId]
        );

        res.status(201).json({
            message: 'Registration successful! You can now log in.'
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Registration failed'
        });
    }
});

// =====================================
// 9. LOGIN
// =====================================

app.post('/login', async (req, res) => {
    try {
        const { email, password, role } = req.body;

        if (!email || !password ||
            !['buyer', 'seller'].includes(role)) {
            return res.status(400).json({
                message: 'Invalid login details'
            });
        }

        const [users] = await db.query(
            'SELECT * FROM users WHERE email = ?',
            [email]
        );

        if (users.length === 0) {
            return res.status(401).json({
                message: 'Invalid email or password'
            });
        }

        const user = users[0];

        const validPassword = await bcrypt.compare(
            password,
            user.password
        );

        if (!validPassword) {
            return res.status(401).json({
                message: 'Invalid email or password'
            });
        }

        const [roles] = await db.query(
            `SELECT role FROM user_roles
             WHERE user_id = ? AND role = ?`,
            [user.id, role]
        );

        if (roles.length === 0) {
            return res.status(403).json({
                message: 'You do not have access to this role'
            });
        }

        // Create a fresh session after successful login
        req.session.regenerate((error) => {
            if (error) {
                console.error(error);
                return res.status(500).json({
                    message: 'Could not create login session'
                });
            }

            req.session.userId = user.id;
            req.session.role = role;

            req.session.save((error) => {
                if (error) {
                    console.error(error);
                    return res.status(500).json({
                        message: 'Could not save login session'
                    });
                }

                res.json({
                    message: 'Login successful!',
                    role: role
                });
            });
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Login failed'
        });
    }
});

// =====================================
// 10. LOGOUT
// =====================================

app.post('/logout', (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            return res.status(500).json({
                message: 'Logout failed'
            });
        }

        res.clearCookie('connect.sid');

        res.json({
            message: 'Logged out successfully!'
        });
    });
});

// =====================================
// 11. DATABASE CONNECTION TEST
// =====================================

db.query('SELECT 1')
    .then(() => {
        console.log('MySQL connected successfully!');
    })
    .catch((error) => {
        console.log('Database connection failed:', error.message);
    });
app.get('/my-products', requireSeller, async (req, res) => {
    try {
        const [products] = await db.query(
            'SELECT * FROM products WHERE seller_id = ?',
            [req.session.userId]
        );

        res.json(products);
    } catch (error) {
        res.status(500).json({
            message: 'Failed to fetch your products'
        });
    }
});

app.post('/cart', requireLogin, async (req, res) => {
    try {
        const productId = Number(req.body.product_id);

        if (!Number.isInteger(productId) || productId <= 0) {
            return res.status(400).json({
                message: 'Invalid product ID'
            });
        }

        const [products] = await db.query(
            `SELECT id, seller_id, status
             FROM products
             WHERE id = ?`,
            [productId]
        );

        if (products.length === 0) {
            return res.status(404).json({
                message: 'Product not found'
            });
        }

        const product = products[0];

        if (product.status !== 'available') {
            return res.status(400).json({
                message: 'This product is no longer available'
            });
        }

        if (Number(product.seller_id) === Number(req.session.userId)) {
            return res.status(400).json({
                message: 'You cannot add your own product'
            });
        }

        await db.query(
            `INSERT INTO cart_items (user_id, product_id, quantity)
             VALUES (?, ?, 1)
             ON DUPLICATE KEY UPDATE quantity = quantity + 1`,
            [req.session.userId, productId]
        );

        res.json({
            message: 'Product added to cart successfully!'
        });

    } catch (error) {
        console.error('ADD TO CART ERROR:', error);

        res.status(500).json({
            message: 'Could not add product to cart'
        });
    }
});

app.get('/cart', requireLogin, async (req, res) => {
    try {
        const [items] = await db.query(
            `SELECT 
                cart_items.id AS cart_id,
                products.id AS product_id,
                products.name,
                products.price,
                products.status,
                cart_items.quantity
             FROM cart_items
             JOIN products ON cart_items.product_id = products.id
             WHERE cart_items.user_id = ?`,
            [req.session.userId]
        );

        const total_items = items.reduce(
            (sum, item) => sum + Number(item.quantity), 0
        );

        res.json({ items, total_items });

    } catch (error) {
        res.status(500).json({ message: 'Could not fetch cart' });
    }
});
app.delete('/cart/:id', requireLogin, async (req, res) => {
    try {
        const [result] = await db.query(
            `DELETE FROM cart_items
             WHERE id = ? AND user_id = ?`,
            [req.params.id, req.session.userId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: 'Cart item not found'
            });
        }

        res.json({ message: 'Item removed from cart' });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Could not remove item'
        });
    }
});
app.get('/me', async (req, res) => {
    if (!req.session.userId) {
        return res.json({ loggedIn: false });
    }

    try {
        const [users] = await db.query(
            'SELECT name FROM users WHERE id = ?',
            [req.session.userId]
        );

        res.json({
            loggedIn: true,
            name: users[0].name,
            role: req.session.role
        });

    } catch (error) {
        res.status(500).json({ message: 'Could not fetch user details' });
    }
});
app.post('/checkout', requireLogin, async (req, res) => {
    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const buyerId = req.session.userId;

        const [cartItems] = await connection.query(
            `SELECT
                ci.product_id,
                ci.quantity,
                p.name,
                p.price,
                p.seller_id,
                p.status
             FROM cart_items ci
             JOIN products p ON ci.product_id = p.id
             WHERE ci.user_id = ?
             FOR UPDATE`,
            [buyerId]
        );

        if (cartItems.length === 0) {
            await connection.rollback();
            return res.status(400).json({
                message: 'Your cart is empty'
            });
        }

        for (const item of cartItems) {
            if (item.status !== 'available') {
                await connection.rollback();
                return res.status(400).json({
                    message: `${item.name} is no longer available`
                });
            }

            if (Number(item.seller_id) === Number(buyerId)) {
                await connection.rollback();
                return res.status(400).json({
                    message: 'You cannot purchase your own product'
                });
            }
        }

        const total = cartItems.reduce(
            (sum, item) => sum + Number(item.price),
            0
        );

        const [orderResult] = await connection.query(
            `INSERT INTO orders (buyer_id, total_amount)
             VALUES (?, ?)`,
            [buyerId, total]
        );

        const orderId = orderResult.insertId;

        for (const item of cartItems) {
            await connection.query(
                `INSERT INTO order_items
                 (order_id, product_id, seller_id, quantity, price_at_purchase)
                 VALUES (?, ?, ?, 1, ?)`,
                [
                    orderId,
                    item.product_id,
                    item.seller_id,
                    item.price
                ]
            );

            await connection.query(
                `UPDATE products
                 SET status = 'sold'
                 WHERE id = ? AND status = 'available'`,
                [item.product_id]
            );
        }

        await connection.query(
            'DELETE FROM cart_items WHERE user_id = ?',
            [buyerId]
        );

        await connection.commit();

        res.json({
            message: 'Order placed successfully!',
            order_id: orderId,
            total: total
        });

    } catch (error) {
        await connection.rollback();

        console.error('CHECKOUT ERROR:', error);

        res.status(500).json({
            message: 'Could not place your order'
        });

    } finally {
        connection.release();
    }
});
app.get('/my-orders', requireLogin, async (req, res) => {
    try {
        const [orders] = await db.query(
            `SELECT
                o.id AS order_id,
                o.total_amount,
                o.order_status,
                o.created_at,
                oi.product_id,
                oi.quantity,
                oi.price_at_purchase,
                p.name AS product_name,
                u.name AS seller_name
             FROM orders o
             JOIN order_items oi ON o.id = oi.order_id
             JOIN products p ON oi.product_id = p.id
             JOIN users u ON oi.seller_id = u.id
             WHERE o.buyer_id = ?
             ORDER BY o.created_at DESC`,
            [req.session.userId]
        );

        res.json(orders);

    } catch (error) {
        console.error('MY ORDERS ERROR:', error);
        res.status(500).json({ message: 'Could not load orders' });
    }
});
app.get('/seller-orders', requireSeller, async (req, res) => {
    try {
        const [orders] = await db.query(
            `SELECT
                o.id AS order_id,
                o.total_amount,
                o.order_status,
                o.created_at,
                oi.product_id,
                oi.quantity,
                oi.price_at_purchase,
                p.name AS product_name,
                u.name AS buyer_name
             FROM order_items oi
             JOIN orders o ON oi.order_id = o.id
             JOIN products p ON oi.product_id = p.id
             JOIN users u ON o.buyer_id = u.id
             WHERE oi.seller_id = ?
             ORDER BY o.created_at DESC`,
            [req.session.userId]
        );

        res.json(orders);

    } catch (error) {
        console.error('SELLER ORDERS ERROR:', error);
        res.status(500).json({ message: 'Could not load seller orders' });
    }
});
// =====================================
// 12. START SERVER
// =====================================

app.listen(3000, () => {
    console.log('Server running on port 3000');
});
