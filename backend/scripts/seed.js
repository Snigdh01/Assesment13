// SYNTHETIC demo data only. Default password for all seeded users: Password#12345 (dev only!)
const bcrypt = require('bcryptjs');
const { pool } = require('../src/db');
(async () => {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed in production');
  const hash = await bcrypt.hash('Password#12345', 10);
  const mk = async (email, name, role) => (await pool.query(
    `INSERT INTO users(email,password_hash,name,role) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [email, hash, name, role])).rows[0].id;
  const admin = await mk('admin@example.test', 'Asha Admin', 'admin');
  const owner = await mk('owner@example.test', 'Omar Owner', 'owner');
  const broker = await mk('broker@example.test', 'Bela Broker', 'broker');
  const fm = await mk('facility@example.test', 'Farid Facility', 'facility_manager');
  await mk('tenant@example.test', 'Tara Tenant', 'prospective_tenant');
  await mk('tenant2@example.test', 'Tej Tenant', 'prospective_tenant');
  const exists = (await pool.query('SELECT id FROM properties WHERE owner_id=$1 LIMIT 1', [owner])).rows[0];
  if (!exists) {
    const props = [['Lakeview Residency', 'MP Nagar Zone 1', 'Bhopal', 23.2332, 77.4340], ['Old City Courts', 'Chowk Bazaar', 'Bhopal', 23.2599, 77.4126], ['Riverside Towers', 'Koramangala 5th Block', 'Bengaluru', 12.9352, 77.6245]];
    for (const [name, addr, city, lat, lng] of props) {
      const p = (await pool.query('INSERT INTO properties(owner_id,name,address_line,city,latitude,longitude) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [owner, name, addr, city, lat, lng])).rows[0].id;
      await pool.query(`INSERT INTO property_staff VALUES ($1,$2,'broker'),($1,$3,'facility_manager')`, [p, broker, fm]);
      for (let i = 1; i <= 3; i++) {
        const u = (await pool.query('INSERT INTO units(property_id,unit_number,bedrooms,bathrooms,area_sqft,monthly_rent) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [p, `A-${100 + i}`, i, 1 + (i > 1 ? 1 : 0), 450 + i * 200, 12000 + i * 6500])).rows[0].id;
        const l = (await pool.query(`INSERT INTO listings(unit_id,title,description,asking_rent,available_from,status,created_by,published_at) VALUES ($1,$2,$3,$4,current_date,'published',$5,now()) RETURNING id`, [u, `${i} BHK at ${name}`, 'Synthetic demo listing.', 12000 + i * 6500, broker])).rows[0].id;
        await pool.query(`INSERT INTO listing_history(listing_id,to_status,changed_by) VALUES ($1,'published',$2)`, [l, broker]);
      }
    }
  }
  console.log('seeded (admin@example.test / owner@example.test / broker@example.test / facility@example.test / tenant@example.test, password Password#12345)');
  void admin; await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
