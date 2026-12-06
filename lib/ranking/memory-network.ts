// In-memory NetworkReader / IntroWriter over rows shaped like the tables in
// docs/2-data-model.md. For tests and for running find_paths before Supabase is up.
// Swap for Davies's lib/network once it lands; the queries here mirror his SQL.

import type { History, Uuid } from './rank.ts';
import type { IntroWriter, NetworkReader, PathRow, ProposedIntro } from './find-paths.ts';

export interface Tables {
  people: { id: Uuid; name: string }[];
  users: { id: Uuid; person_id: Uuid }[];
  follows: { follower_id: Uuid; followed_id: Uuid; platform: string }[];
  connections: {
    user_id: Uuid; // users.id
    person_id: Uuid;
    i_follow: boolean;
    follows_me: boolean;
    dm_count: number;
    last_dm_at: string | null;
  }[];
  intros: {
    id?: Uuid;
    user_id: Uuid;
    friend_id: Uuid | null;
    target_id: Uuid;
    status: string;
    friend_asked_at?: string | null;
    friend_answer?: string | null;
    target_asked_at?: string | null;
    target_answer?: string | null;
    request_id?: Uuid;
    score?: number;
    reason?: string;
    link_code?: string;
  }[];
}

export class MemoryNetwork implements NetworkReader, IntroWriter {
  t: Tables;
  ensured: Uuid[] = [];
  interactions?: NetworkReader['interactions'];
  constructor(t: Tables) { this.t = t; }

  async ensureFollowing(target: Uuid) { this.ensured.push(target); }

  async personOf(user: Uuid) { return this.t.users.find((u) => u.id === user)?.person_id ?? null; }

  /** Takes the user's person id or users.id. */
  private userRow(user: Uuid) {
    return this.t.users.find((u) => u.id === user || u.person_id === user);
  }

  async pathsTo(user: Uuid, target: Uuid): Promise<PathRow[]> {
    const u = this.userRow(user);
    if (!u) return [];
    const f = (a: Uuid, b: Uuid) => this.t.follows.some((x) => x.follower_id === a && x.followed_id === b);
    return this.t.connections
      .filter((c) => c.user_id === u.id && (f(target, c.person_id) || f(c.person_id, target)))
      .map((c) => ({
        friend_id: c.person_id,
        i_follow: c.i_follow,
        follows_me: c.follows_me,
        dm_count: c.dm_count,
        last_dm_at: c.last_dm_at,
        target_follows_friend: f(target, c.person_id),
        friend_follows_target: f(c.person_id, target),
      }));
  }

  async connectedBefore(friend: Uuid, target: Uuid) {
    return this.t.intros.some((i) => i.friend_id === friend && i.target_id === target && i.status === 'connected');
  }

  /**
   * Open asks and last-asked count asks to this person as friend or as target (one open ask per
   * person). Yes rate counts only their answers as a friend: how they respond to being asked to
   * introduce someone, which is what ranking uses it for.
   */
  async history(person: Uuid): Promise<History> {
    let open = 0, last: string | null = null, yes = 0, answered = 0;
    for (const i of this.t.intros) {
      const asFriend = i.friend_id === person;
      const asTarget = i.target_id === person && i.target_asked_at;
      if (asFriend) {
        if (i.status === 'asking_friend') open++;
        if (i.friend_asked_at && (!last || i.friend_asked_at > last)) last = i.friend_asked_at;
        if (i.friend_answer) { answered++; if (i.friend_answer === 'yes') yes++; }
      }
      if (asTarget) {
        if (i.status === 'asking_target') open++;
        if (i.target_asked_at && (!last || i.target_asked_at > last)) last = i.target_asked_at;
      }
    }
    return { open_asks: open, last_asked_at: last, yes_count: yes, answered_count: answered };
  }

  async isUser(person: Uuid) { return this.t.users.some((u) => u.person_id === person); }

  async name(person: Uuid) { return this.t.people.find((p) => p.id === person)?.name ?? 'Someone'; }

  async insertProposed(rows: ProposedIntro[]) {
    for (const r of rows) this.t.intros.push({ ...r });
  }
}
