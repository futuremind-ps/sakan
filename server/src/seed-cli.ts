import { openDb } from './db.js';
import { seedDemo } from './seed.js';
const db = openDb(process.env.DATABASE_PATH || 'data/sakan.db');
console.log(seedDemo(db) ? 'Seeded demo data (demo@sakan.app / demo1234)' : 'Database not empty — nothing seeded');
