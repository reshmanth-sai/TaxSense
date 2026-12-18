// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { splitSqlStatements } from '../../db/migrate';

describe('splitSqlStatements', () => {
  it('a. splits two simple statements', () => {
    expect(splitSqlStatements('SELECT 1; SELECT 2;')).toEqual([
      'SELECT 1',
      'SELECT 2',
    ]);
  });

  it('b. keeps inner semicolons unchanged inside $$ function bodies', () => {
    const sql = [
      'CREATE FUNCTION bump() RETURNS void AS $$ BEGIN x := 1; y := 2; END; $$ LANGUAGE plpgsql;',
      'SELECT 1;',
    ].join('\n');

    const statements = splitSqlStatements(sql);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toBe(
      'CREATE FUNCTION bump() RETURNS void AS $$ BEGIN x := 1; y := 2; END; $$ LANGUAGE plpgsql'
    );
    expect(statements[0]).toContain('x := 1;');
    expect(statements[0]).toContain('y := 2;');
    expect(statements[1]).toBe('SELECT 1');
  });

  it('c. does not split tagged $body$ ... $body$ containing $$ inside', () => {
    const sql = [
      'CREATE FUNCTION tagged_fn() RETURNS text AS $body$',
      'BEGIN',
      "  RETURN '$$; inner; delimiter;';",
      'END;',
      '$body$ LANGUAGE plpgsql;',
      'SELECT 1;',
    ].join('\n');

    const statements = splitSqlStatements(sql);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain("RETURN '$$; inner; delimiter;';");
    expect(statements[0]).toContain('$body$ LANGUAGE plpgsql');
    expect(statements[1]).toBe('SELECT 1');
  });

  it('d. does not treat $1 positional parameters as dollar quotes', () => {
    expect(splitSqlStatements('INSERT INTO t VALUES ($1); SELECT 2')).toEqual([
      'INSERT INTO t VALUES ($1)',
      'SELECT 2',
    ]);
    expect(splitSqlStatements('SELECT $1, $2; SELECT $10;')).toEqual([
      'SELECT $1, $2',
      'SELECT $10',
    ]);
  });

  it('e. removes /* ... */ and nested /* /* */ */ comments without splitting on inner semicolons', () => {
    const sql =
      'SELECT /* a; b; */ 1; SELECT /* outer; /* inner; */ still comment; */ 2;';

    const statements = splitSqlStatements(sql);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toBe('SELECT  1');
    expect(statements[1]).toBe('SELECT  2');
    expect(statements[0]).not.toContain('/*');
    expect(statements[1]).not.toContain('/*');
    expect(statements[1]).not.toContain('*/');
  });

  it('f. keeps semicolons inside single-quoted strings and double-quoted identifiers unchanged', () => {
    const sql = `SELECT "we;ird", 'it''s; fine' FROM "also""semi;colon"; SELECT 2;`;

    expect(splitSqlStatements(sql)).toEqual([
      `SELECT "we;ird", 'it''s; fine' FROM "also""semi;colon"`,
      'SELECT 2',
    ]);
  });

  it('g. drops -- line comments containing semicolons without splitting', () => {
    const sql = [
      '-- leading; comment; with semicolons',
      'SELECT 1; -- inline; comment; also ignored',
      '-- trailing; comment',
    ].join('\n');

    expect(splitSqlStatements(sql)).toEqual(['SELECT 1']);
  });

  it('h. splits a realistic migration modelled on 004_login_function.sql.draft cleanly', () => {
    const sql = `
-- DRAFT 004: login function; comments may contain ; and $1, $2.
SET LOCAL ROLE taxsense_owner;
SET LOCAL search_path = pg_catalog, public;

CREATE OR REPLACE FUNCTION public.taxsense_login(
  p_google_sub      text,
  p_email           text,
  p_display_name    text,
  p_avatar_url      text,
  p_token_hash      text,
  p_user_agent_hash text
)
RETURNS TABLE (
  user_id      uuid,
  google_sub   text,
  email        text,
  display_name text,
  avatar_url   text,
  session_id   uuid,
  expires_at   timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_user    public.users%ROWTYPE;
  v_session public.user_sessions%ROWTYPE;
BEGIN
  -- Input checks; single quotes inside PL/pgSQL comments like ' 123 ' stay untouched.
  IF p_google_sub IS NULL OR p_google_sub !~ '^[^[:space:][:cntrl:]]{1,255}$' THEN
    RAISE EXCEPTION 'taxsense_login: invalid google_sub' USING ERRCODE = '22023';
  END IF;
  IF p_email IS NULL OR pg_catalog.length(p_email) > 320
     OR p_email !~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+$' THEN
    RAISE EXCEPTION 'taxsense_login: invalid email' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.users AS u (google_sub, email, display_name, avatar_url, last_login_at, updated_at)
  VALUES (p_google_sub, p_email, p_display_name, p_avatar_url, pg_catalog.now(), pg_catalog.now())
  ON CONFLICT (google_sub) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        avatar_url = EXCLUDED.avatar_url,
        last_login_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
  RETURNING u.* INTO v_user;

  INSERT INTO public.user_sessions AS s (user_id, token_hash, expires_at, user_agent_hash)
  VALUES (v_user.id, p_token_hash, pg_catalog.now() + interval '168 hours', p_user_agent_hash)
  RETURNING s.* INTO v_session;

  RETURN QUERY SELECT v_user.id, v_user.google_sub, v_user.email, v_user.display_name,
                      v_user.avatar_url, v_session.id, v_session.expires_at;
END
$$;

REVOKE ALL ON FUNCTION public.taxsense_login(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.taxsense_login(text, text, text, text, text, text) TO taxsense_app;
REVOKE INSERT ON public.user_sessions FROM taxsense_app;
DROP FUNCTION IF EXISTS public.taxsense_upsert_google_user(text, text, text, text);
RESET ROLE;

-- Trailing notes; SELECT * FROM public.taxsense_login($1, $2, $3, $4, $5, $6);
`.trim();

    const statements = splitSqlStatements(sql);
    expect(statements).toHaveLength(8);
    expect(statements[0]).toBe('SET LOCAL ROLE taxsense_owner');
    expect(statements[1]).toBe('SET LOCAL search_path = pg_catalog, public');

    const fnStatement = statements[2];
    expect(fnStatement).toContain('CREATE OR REPLACE FUNCTION public.taxsense_login(');
    expect(fnStatement).toContain('SECURITY DEFINER');
    expect(fnStatement).toContain('SET search_path = pg_catalog, pg_temp');
    expect(fnStatement).toContain('LANGUAGE plpgsql');
    expect(fnStatement).toContain(
      "-- Input checks; single quotes inside PL/pgSQL comments like ' 123 ' stay untouched."
    );
    expect(fnStatement).toContain("USING ERRCODE = '22023';");
    expect(fnStatement).toContain('RETURNING u.* INTO v_user;');
    expect(fnStatement).toContain('RETURNING s.* INTO v_session;');
    expect(fnStatement.endsWith('$$')).toBe(true);

    expect(statements[3]).toBe(
      'REVOKE ALL ON FUNCTION public.taxsense_login(text, text, text, text, text, text) FROM PUBLIC'
    );
    expect(statements[4]).toBe(
      'GRANT EXECUTE ON FUNCTION public.taxsense_login(text, text, text, text, text, text) TO taxsense_app'
    );
    expect(statements[5]).toBe('REVOKE INSERT ON public.user_sessions FROM taxsense_app');
    expect(statements[6]).toBe(
      'DROP FUNCTION IF EXISTS public.taxsense_upsert_google_user(text, text, text, text)'
    );
    expect(statements[7]).toBe('RESET ROLE');
  });

  it('splits an RLS migration block modelled on 003_rls.sql.draft cleanly', () => {
    const sql = `
-- 003 RLS draft; comments with $1 and ;
SET LOCAL ROLE taxsense_owner;
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.taxsense_current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN pg_catalog.pg_input_is_valid(ctx.v, 'uuid') THEN ctx.v::uuid END
  FROM (SELECT NULLIF(pg_catalog.current_setting('app.user_id', true), '') AS v) AS ctx
$$;

DROP POLICY IF EXISTS user_sessions_owner ON public.user_sessions;
CREATE POLICY user_sessions_owner ON public.user_sessions
  FOR ALL TO taxsense_app
  USING      (user_id = (SELECT public.taxsense_current_user_id()))
  WITH CHECK (user_id = (SELECT public.taxsense_current_user_id()));

REVOKE ALL ON FUNCTION public.taxsense_current_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.taxsense_current_user_id() TO taxsense_app;
RESET ROLE;
`;

    const statements = splitSqlStatements(sql);
    expect(statements).toHaveLength(8);
    expect(statements[2]).toContain('LANGUAGE sql');
    expect(statements[2]).toContain('SET search_path = pg_catalog, pg_temp');
    expect(statements[2].endsWith('$$')).toBe(true);
    expect(statements[7]).toBe('RESET ROLE');
  });

  it('handles empty inputs, E-strings, and comment boundaries cleanly', () => {
    expect(splitSqlStatements('')).toEqual([]);
    expect(splitSqlStatements('   \n\t ; ;; -- comment\n /* nested /* ; */ */ ')).toEqual([]);
    expect(splitSqlStatements("SELECT E'it\\'s; fine'; SELECT 2;")).toEqual([
      "SELECT E'it\\'s; fine'",
      'SELECT 2',
    ]);
    expect(splitSqlStatements('SELECT/* ; */1; /* -- */ SELECT 2; -- /*\nSELECT 3;')).toEqual([
      'SELECT 1',
      'SELECT 2',
      'SELECT 3',
    ]);
  });
});
