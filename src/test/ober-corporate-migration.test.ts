import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";

const migrationPath = "supabase/migrations/20261221210000_ober_corporate_data_foundation.sql";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COMPANY_A = "aaaaaaaa-1111-4111-8111-111111111111";

let db: PGlite;
let migration: string;

async function asUser(userId: string) {
  await db.exec("RESET ROLE; SET ROLE authenticated;");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
}

async function asDatabaseOwner() {
  await db.exec("RESET ROLE;");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
}

beforeAll(async () => {
  migration = await Bun.file(migrationPath).text();
  db = new PGlite();

  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;

    create schema auth;
    create table auth.users (id uuid primary key);
    create table public.countries (code char(2) primary key);

    insert into auth.users (id) values
      ('${USER_A}'), ('${USER_B}'), ('${ADMIN}');
    insert into public.countries (code) values ('NI');

    grant usage on schema auth to anon, authenticated;
    create function auth.uid()
    returns uuid
    language sql
    stable
    as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;

    create function public.ober_is_admin()
    returns boolean
    language sql
    stable
    as $$
      select current_setting('request.jwt.claim.sub', true) = '${ADMIN}'
    $$;
  `);

  await db.exec(migration);
});

afterAll(async () => {
  await db.close();
});

describe("Ober corporate foundation migration (PGlite)", () => {
  test("creates both isolated tables with RLS enabled", async () => {
    const result = await db.query<{ table_name: string; rowsecurity: boolean }>(`
      select c.relname as table_name, c.relrowsecurity as rowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname in ('ober_corporate_companies', 'ober_corporate_audit')
      order by c.relname
    `);

    expect(result.rows).toEqual([
      { table_name: "ober_corporate_audit", rowsecurity: true },
      { table_name: "ober_corporate_companies", rowsecurity: true },
    ]);
  });

  test("a user can submit only their own pending application", async () => {
    await asUser(USER_A);

    await db.query(`
      insert into public.ober_corporate_companies
        (owner_user_id, company_name, contact_name, contact_email, country_code)
      values ($1, 'Empresa A', 'Contacto A', 'a@example.test', 'NI')
    `, [USER_A]);

    await expect(db.query(`
      insert into public.ober_corporate_companies
        (owner_user_id, company_name, contact_name, contact_email, country_code)
      values ($1, 'Suplantación', 'Contacto B', 'b@example.test', 'NI')
    `, [USER_B])).rejects.toThrow();

    await expect(db.query(`
      insert into public.ober_corporate_companies
        (owner_user_id, company_name, contact_name, contact_email, country_code, status)
      values ($1, 'Autoaprobación', 'Contacto A', 'a@example.test', 'NI', 'approved')
    `, [USER_A])).rejects.toThrow();
  });

  test("a user cannot read another user's company or audit records", async () => {
    await asDatabaseOwner();
    await db.query(`
      insert into public.ober_corporate_companies
        (id, owner_user_id, company_name, contact_name, contact_email, country_code)
      values ($1, $2, 'Empresa A', 'Contacto A', 'a@example.test', 'NI')
    `, [COMPANY_A, USER_A]);
    await db.query(`
      insert into public.ober_corporate_audit
        (company_id, actor_user_id, new_status, reason)
      values ($1, $2, 'under_review', 'Registro de prueba')
    `, [COMPANY_A, ADMIN]);

    await asUser(USER_B);
    const companies = await db.query("select id from public.ober_corporate_companies");
    const audit = await db.query("select id from public.ober_corporate_audit");
    expect(companies.rows).toHaveLength(0);
    expect(audit.rows).toHaveLength(0);

    await asUser(USER_A);
    expect((await db.query("select id from public.ober_corporate_companies")).rows).toHaveLength(1);
    expect((await db.query("select id from public.ober_corporate_audit")).rows).toHaveLength(1);
  });

  test("a confirmed admin can inspect all companies and audit records", async () => {
    await asUser(ADMIN);
    expect((await db.query("select id from public.ober_corporate_companies")).rows).toHaveLength(1);
    expect((await db.query("select id from public.ober_corporate_audit")).rows).toHaveLength(1);
  });

  test("authenticated users cannot modify company decisions or write audit rows", async () => {
    await asUser(ADMIN);
    await expect(db.query("update public.ober_corporate_companies set status = 'approved'")).rejects.toThrow();
    await expect(db.query(`
      insert into public.ober_corporate_audit (company_id, actor_user_id, new_status)
      values ($1, $2, 'approved')
    `, [COMPANY_A, ADMIN])).rejects.toThrow();
    await expect(db.query("delete from public.ober_corporate_audit")).rejects.toThrow();
  });

  test("service_role can append audit entries but cannot update or delete them", async () => {
    await asDatabaseOwner();
    const privileges = await db.query<{ can_select: boolean; can_insert: boolean; can_update: boolean; can_delete: boolean }>(`
      select
        has_table_privilege('service_role', 'public.ober_corporate_audit', 'select') as can_select,
        has_table_privilege('service_role', 'public.ober_corporate_audit', 'insert') as can_insert,
        has_table_privilege('service_role', 'public.ober_corporate_audit', 'update') as can_update,
        has_table_privilege('service_role', 'public.ober_corporate_audit', 'delete') as can_delete
    `);

    expect(privileges.rows[0]).toEqual({
      can_select: true,
      can_insert: true,
      can_update: false,
      can_delete: false,
    });
  });

  test("service_role can append an audit row but cannot rewrite or erase it", async () => {
    await asDatabaseOwner();
    await db.query(`
      insert into public.ober_corporate_companies
        (id, owner_user_id, company_name, contact_name, contact_email, country_code)
      values ($1, $2, 'Empresa A', 'Contacto A', 'a@example.test', 'NI')
      on conflict (id) do nothing
    `, [COMPANY_A, USER_A]);

    await db.exec("SET ROLE service_role;");
    await db.query(`
      insert into public.ober_corporate_audit
        (company_id, actor_user_id, new_status, reason)
      values ($1, $2, 'approved', 'Prueba de inserción privilegiada')
    `, [COMPANY_A, ADMIN]);

    await expect(db.query(`
      update public.ober_corporate_audit
      set reason = 'Modificado'
      where company_id = $1
    `, [COMPANY_A])).rejects.toThrow();

    await expect(db.query(`
      delete from public.ober_corporate_audit
      where company_id = $1
    `, [COMPANY_A])).rejects.toThrow();
  });

  test("status and field-length constraints reject invalid values", async () => {
    await asDatabaseOwner();
    await expect(db.query(`
      insert into public.ober_corporate_companies
        (owner_user_id, company_name, contact_name, contact_email, country_code, status)
      values ($1, 'Empresa inválida', 'Contacto', 'bad@example.test', 'NI', 'active')
    `, [USER_A])).rejects.toThrow();

    await expect(db.query(`
      insert into public.ober_corporate_companies
        (owner_user_id, company_name, contact_name, contact_email, country_code)
      values ($1, repeat('x', 161), 'Contacto', 'bad@example.test', 'NI')
    `, [USER_A])).rejects.toThrow();
  });
});
