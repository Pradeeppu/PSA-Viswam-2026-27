// Create a login from the command line.
//
//   node scripts/create-user.js admin  <username>
//   node scripts/create-user.js school <username> <school_id>
//
// The password is read from the PASSWORD environment variable, or asked for interactively,
// so it never ends up in shell history.
const path = require('path');
const readline = require('readline');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { db, testConnection } = require('../db');
const auth = require('../auth');

function askPassword() {
    if (process.env.PASSWORD) return Promise.resolve(process.env.PASSWORD);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise(resolve => rl.question('Password (min 12 characters): ', answer => { rl.close(); resolve(answer); }));
}

(async () => {
    const [role, username, schoolId] = process.argv.slice(2);
    if (!['admin', 'school'].includes(role) || !username || (role === 'school' && !schoolId)) {
        console.log('Usage:\n  node scripts/create-user.js admin <username>\n  node scripts/create-user.js school <username> <school_id>');
        process.exit(1);
    }
    if (!/^[A-Za-z0-9._-]{3,50}$/.test(username)) {
        console.error('Username must be 3-50 letters, numbers, dots, dashes or underscores');
        process.exit(1);
    }
    if (!(await testConnection())) process.exit(1);
    if (role === 'school' && !(await db.getSchool(schoolId))) {
        console.error(`School ${schoolId} does not exist`);
        process.exit(1);
    }
    if (await db.getUserByUsername(username)) {
        console.error(`Username ${username} is taken`);
        process.exit(1);
    }
    const password = await askPassword();
    const problem = auth.validateNewPassword(password);
    if (problem) {
        console.error(problem);
        process.exit(1);
    }
    await db.createUser({ username, password_hash: auth.hashPassword(password), role, school_id: schoolId });
    console.log(`✅ Created ${role} account "${username}"${role === 'school' ? ` for ${schoolId}` : ''}`);
    process.exit(0);
})();
