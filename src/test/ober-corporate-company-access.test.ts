import { describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";

describe("Ober corporate company access migration", () => {
  test("global admin can see all companies; corporate admins see only their assigned company, including suspended status", async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        create role anon nologin;
        create role authenticated nologin;
        create role service_role nologin bypassrls;
        create schema auth;
        create table auth.users (id uuid primary key, email text);
        create table public.countries (code char(2) primary key);
        insert into auth.users values
          ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin@example.test'),
          ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'company@example.test'),
          ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'other@example.test');
        insert into public.countries values ('NI');
        grant usage on schema auth to anon, authenticated;
        create function auth.uid() returns uuid language sql stable as $$
          select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
        $$;
        create function public.ober_is_admin() returns boolean language sql stable as $$
          select auth.uid() = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
        $$;
      `);
      const sql = await readFile("supabase/migrations/20261222010000_ober_corporate_companies.sql", "utf8");
      await db.exec(sql);
      await db.exec(`
        insert into public.ober_corporate_companies
          (company_name, country_code, admin_user_id, admin_email, created_by)
        values ('Empresa A', 'NI', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'company@example.test', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
        insert into public.ober_corporate_companies
          (company_name, country_code, admin_user_id, admin_email, created_by, status)
        values ('Empresa suspendida', 'NI', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'other@example.test', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'suspended');
      `);
      await db.exec("SET ROLE authenticated;");
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]);
      const own = await db.query("select company_name from public.ober_corporate_companies");
      expect(own.rows).toEqual([{ company_name: "Empresa A" }]);
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", ["cccccccc-cccc-4ccc-8ccc-cccccccccccc"]);
      const suspended = await db.query("select company_name, status from public.ober_corporate_companies");
      expect(suspended.rows).toEqual([{ company_name: "Empresa suspendida", status: "suspended" }]);
      const suspendedMembership = await db.query("select public.ober_is_corporate_admin() as allowed");
      expect(suspendedMembership.rows).toEqual([{ allowed: true }]);
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);
      const all = await db.query("select company_name from public.ober_corporate_companies order by company_name");
      expect(all.rows).toHaveLength(2);
      await expect(db.query(`
        insert into public.ober_corporate_companies
          (company_name, country_code, admin_user_id, admin_email, created_by)
        values ('No autorizado', 'NI', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'no@example.test', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
      `)).rejects.toThrow();
    } finally {
      await db.close();
    }
  });
});
