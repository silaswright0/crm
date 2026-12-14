#!/usr/bin/env bash
# Read-only look at who is using the live app. Run on the server from the project folder:
#
#   bash deploy/users.sh                 overview: totals, signups, active workspaces, mail queue
#   bash deploy/users.sh signups [days]  who signed up lately (default 7 days)
#   bash deploy/users.sh active [days]   workspaces that changed something lately, newest first
#   bash deploy/users.sh user <email>    one account: plan, what is in the book, recent activity
#   bash deploy/users.sh mail            automation letters and moves: queued, sent, failing
#   bash deploy/users.sh logs [since]    the app's log, then live (default: last hour; e.g. 3d, 30min)
#   bash deploy/users.sh requests [hours] traffic from Caddy's access log (default 24 hours)
#   bash deploy/users.sh sql             a psql prompt that cannot change anything
#
# Every query runs in a read-only transaction. It shows record counts and kinds of activity, never
# what people wrote: notes, letters and client details stay out of the output.
# Logins are not recorded (sessions are signed cookies), so "active" means the book changed:
# a record added, a card moved or edited, a letter sent, an import, or an API key used.
# Times show in MONITOR_TZ (default America/Toronto).
set -euo pipefail
cd "$(dirname "$0")/.." || exit 1

tz="${MONITOR_TZ:-America/Toronto}"

psql_ro() {
  docker compose exec -T -e PGOPTIONS="-c default_transaction_read_only=on -c timezone=$tz" \
    postgres psql -X -q -U busyns -d busyns -v ON_ERROR_STOP=1 -P pager=off -P null='-' "$@"
}

# Last change per workspace, from every table a person's work touches.
last_seen_cte="
with touched as (
  select workspace_id, max(created_at) as at from activities group by 1
  union all select workspace_id, max(updated_at) from cards group by 1
  union all select workspace_id, max(created_at) from people group by 1
  union all select workspace_id, max(created_at) from organizations group by 1
  union all select workspace_id, max(created_at) from messages where direction = 'out' group by 1
  union all select workspace_id, max(created_at) from imports group by 1
  union all select workspace_id, max(last_used_at) from api_keys group by 1
), last_seen as (
  select workspace_id, max(at) as at from touched group by 1
)"

days_arg() {
  [[ "${1:-}" =~ ^[0-9]+$ ]] || { [[ -z "${1:-}" ]] && { echo 7; return; }; echo "Days must be a whole number" >&2; exit 1; }
  echo "$1"
}

overview() {
  psql_ro <<SQL
\echo '== Accounts'
select
  (select count(*) from workspaces)                                            as workspaces,
  (select count(*) from users)                                                 as users,
  (select count(*) from workspaces where plan = 'pro')                         as pro,
  (select count(*) from workspaces where subscription_status = 'past_due')     as past_due,
  (select count(*) from users where created_at > now() - interval '1 day')     as "signups 24h",
  (select count(*) from users where created_at > now() - interval '7 days')    as "signups 7d",
  (select count(*) from users where created_at > now() - interval '30 days')   as "signups 30d";

\echo '== Active workspaces (the book changed)'
$last_seen_cte
select
  count(*) filter (where at > now() - interval '1 day')   as "24h",
  count(*) filter (where at > now() - interval '7 days')  as "7d",
  count(*) filter (where at > now() - interval '30 days') as "30d"
from last_seen;

\echo '== Usage'
select
  (select count(*) from people)                                       as people,
  (select count(*) from organizations)                                as organizations,
  (select count(*) from cards)                                        as cards,
  (select count(*) from automations where paused_at is null)          as "live rules",
  (select count(*) from mail_accounts)                                as "mail connected",
  (select count(*) from mcp_tokens)                                   as "mcp tokens",
  (select count(*) from api_keys)                                     as "api keys",
  (select count(*) from imports where created_at > now() - interval '7 days') as "imports 7d";

\echo '== Automation queue'
select
  (select count(*) from scheduled_sends where sent_at is null and abandoned_at is null)  as "letters waiting",
  (select count(*) from scheduled_sends where sent_at > now() - interval '1 day')        as "sent 24h",
  (select count(*) from scheduled_sends where abandoned_at > now() - interval '7 days')  as "gave up 7d",
  (select count(*) from scheduled_moves where moved_at is null and abandoned_at is null) as "moves waiting",
  (select count(*) from scheduled_moves where abandoned_at > now() - interval '7 days')  as "moves gave up 7d";
SQL
}

signups() {
  local days; days=$(days_arg "${1:-}")
  psql_ro -v days="$days" <<SQL
\echo '== Signups in the last ' :days ' days'
select
  to_char(u.created_at, 'YYYY-MM-DD HH24:MI') as joined,
  u.name, u.email, w.name as workspace, w.plan,
  (select count(*) from people p where p.workspace_id = w.id) as people,
  (select count(*) from cards c where c.workspace_id = w.id)  as cards,
  (select count(*) from imports i where i.workspace_id = w.id) as imports
from users u join workspaces w on w.id = u.workspace_id
where u.created_at > now() - make_interval(days => :days)
order by u.created_at desc;
SQL
}

active() {
  local days; days=$(days_arg "${1:-}")
  psql_ro -v days="$days" <<SQL
\echo '== Workspaces that changed something in the last ' :days ' days'
$last_seen_cte
select
  to_char(l.at, 'YYYY-MM-DD HH24:MI') as "last change",
  w.name as workspace, w.plan,
  (select string_agg(u.email, ', ') from users u where u.workspace_id = w.id) as users,
  (select count(*) from activities a where a.workspace_id = w.id
     and a.created_at > now() - make_interval(days => :days)) as "timeline entries",
  (select count(*) from cards c where c.workspace_id = w.id
     and c.created_at > now() - make_interval(days => :days)) as "new cards",
  (select count(*) from messages m where m.workspace_id = w.id and m.direction = 'out'
     and m.created_at > now() - make_interval(days => :days)) as "letters sent"
from last_seen l join workspaces w on w.id = l.workspace_id
where l.at > now() - make_interval(days => :days)
order by l.at desc;
SQL
}

user_detail() {
  [[ -n "${1:-}" ]] || { echo "Usage: bash deploy/users.sh user <email or part of it>" >&2; exit 1; }
  psql_ro -v who="%${1}%" <<SQL
\echo '== Matching accounts'
select u.email, u.name, to_char(u.created_at, 'YYYY-MM-DD HH24:MI') as joined,
       w.name as workspace, w.plan, w.subscription_status as subscription, w.id as workspace_id
from users u join workspaces w on w.id = u.workspace_id
where u.email ilike :'who'
order by u.created_at desc;

\echo '== What is in their book'
select w.name as workspace,
  (select count(*) from people p where p.workspace_id = w.id)           as people,
  (select count(*) from organizations o where o.workspace_id = w.id)    as organizations,
  (select count(*) from cards c where c.workspace_id = w.id)            as cards,
  (select count(*) from pipelines pl where pl.workspace_id = w.id)      as pipelines,
  (select count(*) from automations a where a.workspace_id = w.id)      as rules,
  (select count(*) from next_actions n where n.workspace_id = w.id and not n.done) as "open next steps",
  exists (select 1 from mail_accounts m where m.workspace_id = w.id)    as "mail connected",
  exists (select 1 from mcp_tokens t where t.workspace_id = w.id)       as mcp,
  to_char((select max(k.last_used_at) from api_keys k where k.workspace_id = w.id), 'YYYY-MM-DD HH24:MI') as "api key last used"
from workspaces w
where w.id in (select workspace_id from users where email ilike :'who');

\echo '== Last 15 timeline entries (kind only)'
select to_char(a.created_at, 'YYYY-MM-DD HH24:MI') as at, a.kind,
       case when a.import_id is not null then 'import' else '' end as via
from activities a
where a.workspace_id in (select workspace_id from users where email ilike :'who')
order by a.created_at desc
limit 15;

\echo '== Imports'
select to_char(created_at, 'YYYY-MM-DD HH24:MI') as at, source,
       case when undone_at is not null then 'undone' else '' end as undone
from imports
where workspace_id in (select workspace_id from users where email ilike :'who')
order by created_at desc
limit 10;
SQL
}

mail_queue() {
  psql_ro <<SQL
\echo '== Letters waiting to go (by hour due)'
select to_char(date_trunc('hour', due_at), 'YYYY-MM-DD HH24:00') as due, count(*) as letters
from scheduled_sends
where sent_at is null and abandoned_at is null
group by 1 order by 1 limit 24;

\echo '== Letters that are retrying or gave up (last 7 days)'
select to_char(s.due_at, 'YYYY-MM-DD HH24:MI') as due, w.name as workspace, s.attempts,
       case when s.abandoned_at is not null then 'gave up' else 'retrying' end as state,
       left(s.last_error, 80) as error
from scheduled_sends s join workspaces w on w.id = s.workspace_id
where s.last_error is not null and s.sent_at is null
  and s.created_at > now() - interval '7 days'
order by s.due_at desc limit 20;

\echo '== Card moves that failed (last 7 days)'
select to_char(m.due_at, 'YYYY-MM-DD HH24:MI') as due, w.name as workspace, left(m.last_error, 80) as error
from scheduled_moves m join workspaces w on w.id = m.workspace_id
where m.abandoned_at is not null and m.created_at > now() - interval '7 days'
order by m.due_at desc limit 20;
SQL
}

# The journal keeps the app's log across deploys (deploy/logging.sh); Docker's own copy starts over
# with each new container.
app_logs() {
  [[ "$1" =~ ^[0-9]+(min|h|d)$ ]] || { echo "Give a span like 30min, 6h or 3d" >&2; exit 1; }
  if [[ "$(docker info --format '{{.LoggingDriver}}')" == journald ]]; then
    local since="${1/min/ min}"; since="${since/h/ hours}"; since="${since/d/ days}"
    # By container name too: a staging copy on this server (deploy/staging.sh) also has a "web".
    local name; name=$(docker compose ps -a --format '{{.Name}}' web 2>/dev/null | head -n 1)
    journalctl COM_DOCKER_COMPOSE_SERVICE=web ${name:+CONTAINER_NAME=$name} --since "$since ago" --follow -o short-iso
  else
    docker compose logs --since "$1" --follow --timestamps web
  fi
}

# Counts from Caddy's access log, which holds paths and status codes, not who asked.
requests() {
  [[ "$1" =~ ^[0-9]+$ ]] || { echo "Hours must be a whole number" >&2; exit 1; }
  ls /var/log/caddy/access*.log* >/dev/null 2>&1 || { echo "No access log yet: run  sudo bash deploy/caddy.sh" >&2; exit 1; }
  command -v jq >/dev/null || { echo "Needs jq: sudo apt-get install -y jq" >&2; exit 1; }
  local lines
  lines=$(zcat -f /var/log/caddy/access*.log* | jq -c --argjson h "$1" 'select(.ts > (now - $h * 3600))')
  echo "== Requests in the last $1 hours by site and status"
  jq -r '"\(.request.host)  \(.status)"' <<< "$lines" | sort | uniq -c | sort -rn
  echo
  echo "== Busiest pages (ids folded to :id)"
  jq -r '"\(.request.method) \(.request.uri)"' <<< "$lines" \
    | sed -E 's#/[0-9a-f]{8}-[0-9a-f-]{27}#/:id#g' | sort | uniq -c | sort -rn | head -n 20
  echo
  echo "== Server errors (5xx), newest last"
  jq -r 'select(.status >= 500) | "\(.ts | localtime | strftime("%Y-%m-%d %H:%M"))  \(.status)  \(.request.method) \(.request.host)\(.request.uri)"' <<< "$lines" | tail -n 20
  echo
  echo "== Slowest (over 2 s)"
  jq -r 'select(.duration > 2) | "\(.duration * 10 | floor / 10)s  \(.request.method) \(.request.uri)"' <<< "$lines" | sort -rn | head -n 10
}

case "${1:-overview}" in
  overview) overview ;;
  signups)  signups "${2:-}" ;;
  active)   active "${2:-}" ;;
  user)     user_detail "${2:-}" ;;
  mail)     mail_queue ;;
  logs)     app_logs "${2:-1h}" ;;
  requests) requests "${2:-24}" ;;
  sql)      docker compose exec -e PGOPTIONS="-c default_transaction_read_only=on -c timezone=$tz" \
              postgres psql -U busyns -d busyns ;;
  *) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
