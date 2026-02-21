require('dotenv').config();
const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const bodyParser = require('body-parser');
const path = require('path');
const jwt = require('jsonwebtoken');
const cron = require('node-cron');

const app = express();
const PORT = process.env.PORT || 3001;
const SECRET_KEY = process.env.SECRET_KEY || 'default_secret_key';

// Middleware
app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(bodyParser.json());

// Database setup
const dbPath = path.resolve(__dirname, process.env.DB_NAME || 'crm.db');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('Could not connect to database', err);
    } else {
        console.log('Connected to SQLite database');
    }
});

// Initialize Tables
db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tab TEXT NOT NULL,
        fio TEXT DEFAULT '',
        sana TEXT DEFAULT '',
        model TEXT DEFAULT '',
        imei TEXT DEFAULT '',
        gb TEXT DEFAULT '',
        purchase_price REAL DEFAULT 0,
        sold_date TEXT DEFAULT '',
        sale_price REAL DEFAULT 0,
        kim_imei TEXT DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Migration: Rename 'koreyskiy' to 'koreskiy' if it exists to match user spelling
    db.run("UPDATE items SET tab = 'koreskiy' WHERE tab = 'koreyskiy'");
    // Migration: Add kim_imei column if it doesn't exist
    db.run("ALTER TABLE items ADD COLUMN kim_imei TEXT DEFAULT ''", (err) => {
        if (err && !err.message.includes('duplicate column')) console.error('kim_imei migration:', err.message);
    });
});

// --- AUTHENTICATION MIDDLEWARE ---
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) return res.sendStatus(401);

    jwt.verify(token, SECRET_KEY, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
};

// --- CRON JOB (Har 3 soniyada) ---
cron.schedule('*/3 * * * * *', () => {
    console.log('Cron ishlayapti: Har 3 soniyada...', new Date().toLocaleTimeString());
});

// --- ROUTES ---

// 0. LOGIN
app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    if (username === 'tel45' && password === '4545') {
        const token = jwt.sign({ username }, SECRET_KEY, { expiresIn: '24h' });
        res.json({ token });
    } else {
        res.status(401).json({ error: 'Login yoki parol noto\'g\'ri' });
    }
});

// 1. Init/Fill Tab Rows
app.post('/api/init-tab', authenticateToken, (req, res) => {
    const { tab } = req.body;
    if (!tab) return res.status(400).json({ error: 'Tab required' });

    db.get("SELECT COUNT(*) as count FROM items WHERE tab = ?", [tab], (err, row) => {
        if (err) return res.status(500).json({ error: err.message });

        if (row.count < 5000) {
            const needed = 5000 - row.count;
            const batchSize = 500;
            let inserted = 0;

            const insertBatch = () => {
                const stmt = db.prepare("INSERT INTO items (tab) VALUES (?)");
                for (let i = 0; i < batchSize; i++) {
                    if (inserted >= needed) break;
                    stmt.run(tab);
                    inserted++;
                }
                stmt.finalize((e) => {
                    if (e) console.error(e);
                    if (inserted < needed) {
                        insertBatch();
                    } else {
                        res.json({ message: `Added ${needed} empty rows` });
                    }
                });
            };

            db.serialize(() => {
                db.run("BEGIN TRANSACTION");
                insertBatch();
                db.run("COMMIT");
            });
        } else {
            res.json({ message: 'Enough rows' });
        }
    });
});

// 2. Get Items
app.get('/api/items', authenticateToken, (req, res) => {
    const { tab, limit = 50, offset = 0, search = '' } = req.query;
    if (!tab) return res.status(400).json({ error: 'Tab required' });

    let query = "SELECT * FROM items WHERE tab = ?";
    let params = [tab];

    if (search) {
        query += " AND (fio LIKE ? OR model LIKE ? OR imei LIKE ? OR sana LIKE ? OR sold_date LIKE ?)";
        const like = `%${search}%`;
        params.push(like, like, like, like, like);
    }

    query += " ORDER BY id ASC LIMIT ? OFFSET ?";
    params.push(Number(limit), Number(offset));

    db.all(query, params, (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows);
    });
});

// 3. Add Row
app.post('/api/items', authenticateToken, (req, res) => {
    const { tab } = req.body;
    const stmt = db.prepare("INSERT INTO items (tab, created_at) VALUES (?, CURRENT_TIMESTAMP)");
    stmt.run(tab, function (err) {
        if (err) return res.status(500).json({ error: err.message });
        db.get("SELECT * FROM items WHERE id = ?", [this.lastID], (err, row) => {
            res.json(row);
        });
    });
    stmt.finalize();
});

// 4. Update Row
app.put('/api/items/:id', authenticateToken, (req, res) => {
    const { id } = req.params;
    const { fio, sana, model, imei, gb, purchase_price, sold_date, sale_price, kim_imei } = req.body;

    const sql = `UPDATE items SET 
        fio = COALESCE(?, fio),
        sana = COALESCE(?, sana),
        model = COALESCE(?, model),
        imei = COALESCE(?, imei),
        gb = COALESCE(?, gb),
        purchase_price = COALESCE(?, purchase_price),
        sold_date = COALESCE(?, sold_date),
        sale_price = COALESCE(?, sale_price),
        kim_imei = COALESCE(?, kim_imei)
        WHERE id = ?`;

    db.run(sql, [fio, sana, model, imei, gb, purchase_price, sold_date, sale_price, kim_imei, id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        db.get("SELECT * FROM items WHERE id = ?", [id], (err, row) => {
            res.json(row);
        });
    });
});

// 4.1 Bulk Update Rows
app.post('/api/items/bulk-update', authenticateToken, (req, res) => {
    const { items } = req.body;
    if (!items || !Array.isArray(items)) {
        return res.status(400).json({ error: 'Items array is required' });
    }

    db.serialize(() => {
        db.run("BEGIN TRANSACTION");
        const stmt = db.prepare(`UPDATE items SET 
            fio = ?, sana = ?, model = ?, imei = ?, gb = ?, 
            purchase_price = ?, sold_date = ?, sale_price = ?, kim_imei = ?
            WHERE id = ?`);

        let errorOccurred = false;
        items.forEach(item => {
            stmt.run([
                item.fio || '',
                item.sana || '',
                item.model || '',
                item.imei || '',
                item.gb || '',
                item.purchase_price || 0,
                item.sold_date || '',
                item.sale_price || 0,
                item.kim_imei || '',
                item.id
            ], (err) => {
                if (err) errorOccurred = true;
            });
        });

        stmt.finalize((err) => {
            if (err || errorOccurred) {
                db.run("ROLLBACK");
                return res.status(500).json({ error: 'Bulk update failed' });
            }
            db.run("COMMIT", (err) => {
                if (err) return res.status(500).json({ error: 'Transaction commit failed' });
                res.json({ message: 'Saved successfully', count: items.length });
            });
        });
    });
});

// 5. Delete Row
app.delete('/api/items/:id', authenticateToken, (req, res) => {
    const { id } = req.params;
    db.run("DELETE FROM items WHERE id = ?", [id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ deleted: this.changes });
    });
});

// 6. Return Item
app.post('/api/items/:id/return', authenticateToken, (req, res) => {
    const { id } = req.params;
    const sql = "UPDATE items SET sold_date = '', sale_price = 0 WHERE id = ?";
    db.run(sql, [id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        db.get("SELECT * FROM items WHERE id = ?", [id], (err, row) => {
            res.json(row);
        });
    });
});

// 7. Stats
app.get('/api/stats', authenticateToken, (req, res) => {
    const { tab } = req.query;
    if (!tab) return res.status(400).json({ error: 'Tab required' });

    const sql = `
        SELECT 
            COUNT(*) as total_rows_count,
            COUNT(CASE WHEN (purchase_price > 0 OR (model IS NOT NULL AND model != '') OR (imei IS NOT NULL AND imei != '') OR sale_price > 0) THEN 1 END) as total_items_count,
            SUM(CASE WHEN (purchase_price != 0 OR model != '' OR imei != '' OR sale_price != 0) THEN purchase_price ELSE 0 END) as total_inventory_value,
            SUM(CASE WHEN (sold_date != '' AND sold_date IS NOT NULL) THEN purchase_price ELSE 0 END) as total_purchase_sold,
            SUM(CASE WHEN (sold_date != '' AND sold_date IS NOT NULL) THEN sale_price ELSE 0 END) as total_sales
        FROM items WHERE tab = ?`;

    db.get(sql, [tab], (err, row) => {
        if (err) return res.status(500).json({ error: err.message });
        const stats = row || { total_rows_count: 0, total_items_count: 0, total_inventory_value: 0, total_purchase_sold: 0, total_sales: 0 };
        stats.total_profit = (stats.total_sales || 0) - (stats.total_purchase_sold || 0);
        res.json(stats);
    });
});

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
