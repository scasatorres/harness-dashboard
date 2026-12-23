#!/bin/sh
# Reads the status line JSON on stdin and appends the account quota to
# <data dir>/quota.jsonl when it changes. Usage: <this script> [data dir]
umask 077
dir="${1:-${HARNESS_DASHBOARD_DATA_DIR:-$HOME/.local/share/harness-dashboard}}"

payload=$(jq -c '
  def window:
    if type == "object" and (.used_percentage | type) == "number" and (.resets_at | type) == "number"
    then {usedPercentage: .used_percentage, resetsAt: .resets_at}
    else null end;
  (.rate_limits // {})
  | {fiveHour: (.five_hour | window), sevenDay: (.seven_day | window)}
  | with_entries(select(.value != null))
  | select(length > 0)
') || exit 0
[ -n "$payload" ] || exit 0

mkdir -p "$dir" || exit 0
file="$dir/quota.jsonl"
fields=${payload#?}
# Several sessions can alternate between values already stored: look back a little.
[ -f "$file" ] && tail -n 20 "$file" | grep -qF -- ",$fields" && exit 0
printf '{"at":%s,%s\n' "$(date +%s)" "$fields" >>"$file"
