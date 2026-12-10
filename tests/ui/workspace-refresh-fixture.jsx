// Synthetic users and records only; the real AuthGate, MFA gate and workspace render here.
import { createRoot } from 'react-dom/client';
import { AuthGate } from '../../components/auth/auth-gate';

const role = new URLSearchParams(location.search).get('role') === 'coach' ? 'coach' : 'admin';
const userId = role === 'admin' ? '00000000-0000-0000-0000-000000000001' : '00000000-0000-0000-0000-000000000002';
const group = { id: '00000000-0000-0000-0000-000000000003', code: 'U8A', age: 8, group_kind: 'age', season: '2026/2027', cohort_birth_year: 2019, is_active: true };
const locationGroup = { ...group, id: '00000000-0000-0000-0000-000000000004', code: 'Лок. №5 Kids 2', age: null, team_suffix: 'Junior', team_number: 2, group_kind: 'location', location: { id: 'school-5', school_number: 5, name: 'Школа №5', venue_id: 'hall-5' } };
const player = (id, name, groupId = group.id) => ({ id, group_id: groupId, full_name: name, birth_year: 2019, is_active: true, updated_at: '2026-12-10T12:00:00Z', player_photos: [], uniform_requests: [], groups: group });
const db = {
  profiles: [{ id: userId, first_name: 'Тест', last_name: 'Тренер', middle_name: null, full_name: 'Тренер Тест', role, status: 'active', email: 'synthetic@example.test', must_change_password: false }],
  groups: [group, locationGroup], players: [player('player-1', 'Зразок Марко')],
  coach_group_assignments: [group, locationGroup].map(g => ({ group_id: g.id, is_active: true, coach_slot: 1, coach: { full_name: 'Тригуба Віталій Вікторович' } })),
  club_season_settings: [{ start_year: 2026 }], monthly_payments: [],
  club_locations: [locationGroup.location], venues: [{ id: 'hall-5', name: 'Зал школи №5', is_active: true }],
};
const qa = { db, calls: [], refreshSessions: 0, mfaChecks: 0, aal: 'aal2', failTables: [], delayTables: [], player };
window.workspaceRefreshQa = qa;
class Query {
  constructor(table) { this.table = table; this.filters = []; }
  select() { return this; }
  order() { return this; }
  abortSignal() { return this; }
  eq(key, value) { this.filters.push(row => row[key] === value); return this; }
  neq(key, value) { this.filters.push(row => row[key] !== value); return this; }
  in(key, values) { this.filters.push(row => values.includes(row[key])); return this; }
  lte(key, value) { this.filters.push(row => row[key] <= value); return this; }
  gte() { return this; }
  lt() { return this; }
  gt() { return this; }
  is() { return this; }
  not() { return this; }
  or() { return this; }
  limit() { return this; }
  range(from, to) { this.bounds = [from, to]; return this; }
  maybeSingle() { this.one = true; return this; }
  single() { this.one = true; return this; }
  then(resolve, reject) { return Promise.resolve().then(async () => {
    qa.calls.push(this.table);
    const rows = structuredClone((db[this.table] ?? []).filter(row => this.filters.every(test => test(row))));
    if (qa.delayTables.includes(this.table)) await new Promise(done => setTimeout(done, 100));
    if (qa.failTables.includes(this.table)) return { data: null, count: null, error: { message: 'Synthetic network failure' } };
    return { data: this.one ? rows[0] ?? null : this.bounds ? rows.slice(this.bounds[0], this.bounds[1] + 1) : rows, count: rows.length, error: null };
  }).then(resolve, reject); }
}
const session = { user: { id: userId, email: 'synthetic@example.test', last_sign_in_at: new Date().toISOString() }, access_token: 'synthetic-token' };
qa.client = {
  from: table => new Query(table),
  rpc: async (name, args) => {
    qa.calls.push(name);
    if (name === 'group_player_ids') return { data: db.players.filter(row => row.group_id === args.p_group_id && row.is_active).map(row => ({ player_id: row.id, primary_group_code: group.code })), error: null };
    throw new Error(`Unexpected RPC: ${name}`);
  },
  auth: {
    getSession: async () => ({ data: { session }, error: null }),
    refreshSession: async () => { qa.refreshSessions++; return { data: { session }, error: null }; },
    onAuthStateChange: callback => { qa.authChanged = callback; return { data: { subscription: { unsubscribe() {} } } }; },
    signOut: async () => { qa.authChanged?.('SIGNED_OUT', null); return { error: null }; },
    mfa: {
      getAuthenticatorAssuranceLevel: async () => { qa.mfaChecks++; return { data: { currentLevel: qa.aal }, error: null }; },
      listFactors: async () => ({ data: { totp: [{ id: 'synthetic-factor', status: 'verified' }] }, error: null }),
    },
  },
  storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) },
};
sessionStorage.setItem(`champion:active-view:${userId}`, role === 'admin' ? 'groups' : 'players');
createRoot(document.getElementById('root')).render(<AuthGate />);
