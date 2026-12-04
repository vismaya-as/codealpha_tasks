
const db = require('./db');

let bcrypt;

try {
    bcrypt = require('bcrypt');
} catch {
    bcrypt = require('bcryptjs');
}

const accounts = [
    'alex@test.com',
    'taylor@test.com',
    'jordan@test.com'
];

const newPassword = 'CampusLoop@123';

async function resetPasswords() {
    try {
        const [columns] = await db.query('SHOW COLUMNS FROM users');

        const passwordColumn = columns.find(c =>
            ['password', 'password_hash'].includes(c.Field)
        )?.Field;

        if (!passwordColumn) {
            throw new Error('Could not find the password column in users table.');
        }

        const hashedPassword = await bcrypt.hash(newPassword, 10);

        for (const email of accounts) {
            const [result] = await db.query(
                `UPDATE users SET \`${passwordColumn}\` = ? WHERE email = ?`,
                [hashedPassword, email]
            );

            if (result.affectedRows > 0) {
                console.log(`Password reset: ${email}`);
            } else {
                console.log(`Account not found: ${email}`);
            }
        }

        console.log('\nNew password for all existing accounts:', newPassword);
    } catch (error) {
        console.error('Reset failed:', error.message);
    } finally {
        await db.end();
    }
}

resetPasswords();
