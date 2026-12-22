// Local data for security/idor-cases.json. Refuses any database that is not on this machine.
//   node --env-file=.env.local security/idor-seed.mjs          add it
//   node --env-file=.env.local security/idor-seed.mjs clean    remove it
import crypto from "node:crypto";
import postgres from "postgres";

const url = process.env.DATABASE_URL ?? "";
if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
  console.error("idor-seed: DATABASE_URL must point at a database on this machine");
  process.exit(1);
}
const sql = postgres(url, { max: 1 });
const USERS = ["a", "b", "c"];

if (process.argv[2] === "clean") {
  await sql`delete from "user" where id in ('idor_user_a', 'idor_user_b', 'idor_user_c')`;
  await sql`delete from shows where id = 'show_idor_seed'`;
} else {
  for (const u of USERS) {
    const key = `evo_local_idor_${u}`;
    const hash = crypto.createHash("sha256").update(key).digest("hex");
    await sql`insert into "user" (id, name, email, created_at, updated_at)
      values (${`idor_user_${u}`}, ${`Idor ${u}`}, ${`idor-${u}@example.invalid`}, now(), now())
      on conflict (id) do nothing`;
    await sql`insert into api_keys (id, user_id, name, key_hash, prefix)
      values (${`idor_key_${u}`}, ${`idor_user_${u}`}, 'IDOR probe', ${hash}, ${key.slice(0, 12)})
      on conflict (id) do nothing`;
  }
  await sql`insert into shows (id, slug, title) values ('show_idor_seed', 'idor-seed-show', 'IDOR seed show')
    on conflict (id) do nothing`;
  await sql`insert into reviews (id, target_type, target_id, user_id, rating, body)
    values ('review_idor_a', 'show', 'show_idor_seed', 'idor_user_a', 4, 'Seed review')
    on conflict do nothing`;
}
console.log("idor-seed: done");
await sql.end();
