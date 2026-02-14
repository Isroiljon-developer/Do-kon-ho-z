const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('crm.db');

db.run("UPDATE items SET tab = 'yangi' WHERE tab = 'rabochiy'", function (err) {
    if (err) {
        console.error('Error:', err.message);
    } else {
        console.log(`Updated ${this.changes} rows from 'rabochiy' to 'yangi'.`);
    }
});
