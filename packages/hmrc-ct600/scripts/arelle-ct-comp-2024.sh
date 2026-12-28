#!/usr/bin/env bash
# Validate rendered tax computations with Arelle against HMRC's published
# CT2024-v1.0.0 ct-comp taxonomy package, the latest one with linkbases that
# can be downloaded (CT2025 is sent only to registered developers).
#
#   scripts/arelle-ct-comp-2024.sh <computation.html>...
#
# HMRC accepts CT2024 only for accounting periods ending on or before
# 31 March 2026 ("Taxonomies accepted by HMRC", section 1.1), so a document
# whose EndOfPeriodCoveredByReturn is later is skipped and counted. For the
# others the document's ct-comp 2025 namespace and schemaRef are rewritten to
# 2024 (every concept the renderer emits exists in CT2024 under the same name)
# and Arelle validates XBRL 2.1, Inline XBRL 1.1, XBRL Dimensions against the
# definition linkbase (hypercubes), and the calculation checks it runs by
# default. It does not prove the 2025 linkbases agree with the 2024 ones.
#
# Environment:
#   HMRC_CT_ARELLE   arelleCmdLine (default: ~/.cache/uk-filing/arelle/bin/arelleCmdLine)
#   HMRC_CT_COMP_2024_TAXONOMY  CT2024-v1.0.0.zip
#                    (default: ~/.cache/uk-filing/taxonomies/ct-comp/CT2024-v1.0.0.zip)
#   JOBS             parallel Arelle runs (default 4)
#   CT2024_ALL_PERIODS=1  validate later periods too: a structural check of
#                    contexts and dimensions only, since HMRC would not
#                    accept CT2024 for them
#
# Prints one line per document (ok, errors, or skipped) and a total; exits 1
# when any validated document has an error.
set -euo pipefail

[ $# -gt 0 ] || { echo "usage: arelle-ct-comp-2024.sh <computation.html>..." >&2; exit 2; }
arelle=${HMRC_CT_ARELLE:-$HOME/.cache/uk-filing/arelle/bin/arelleCmdLine}
package=${HMRC_CT_COMP_2024_TAXONOMY:-$HOME/.cache/uk-filing/taxonomies/ct-comp/CT2024-v1.0.0.zip}
jobs=${JOBS:-4}
[ -f "$package" ] || { echo "no CT2024 package at $package" >&2; exit 2; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

one() { # file work arelle package
	local file=$1 work=$2 arelle=$3 package=$4
	local name end ymd copy log
	name=$(basename "$file" .html)
	end=$(grep -o 'name="ct-comp:EndOfPeriodCoveredByReturn"[^>]*>[0-9/]*<' "$file" | grep -o '[0-9][0-9]/[0-9][0-9]/[0-9]\{4\}' || true)
	ymd=${end:6:4}-${end:3:2}-${end:0:2}
	if [ -z "$end" ] || { [[ "$ymd" > "2026-03-31" ]] && [ -z "${CT2024_ALL_PERIODS:-}" ]; }; then
		echo "skipped $name (period ends $ymd, after CT2024's last period)"
		return 0
	fi
	copy="$work/$name.html"
	sed -e 's|http://www.hmrc.gov.uk/schemas/ct/comp/2025-01-01/ct-comp-2025.xsd|http://www.hmrc.gov.uk/schemas/ct/comp/2024-01-01/ct-comp-2024.xsd|' \
		-e 's|http://www.hmrc.gov.uk/schemas/ct/comp/2025-01-01|http://www.hmrc.gov.uk/schemas/ct/comp/2024-01-01|g' "$file" >"$copy"
	log="$work/$name.log"
	"$arelle" --packages "$package" --internetConnectivity=offline --file "$copy" --validate \
		--logLevel=warning --logFormat="%(levelname)s|%(messageCode)s|%(message)s" --logFile "$log" >/dev/null 2>&1 || true
	touch "$log"
	local errors
	errors=$(grep -c '^ERROR\|^CRITICAL' "$log" || true)
	if [ "$errors" -eq 0 ]; then
		echo "ok $name ($(grep -c '^WARNING' "$log" || true) warnings)"
	else
		echo "errors $name: $errors"
		grep '^ERROR\|^CRITICAL' "$log" | sed 's/^/  /' | head -20
	fi
}
export -f one

printf '%s\0' "$@" | xargs -0 -P "$jobs" -I{} bash -c 'one "$@"' _ {} "$work" "$arelle" "$package" | tee "$work/all.txt"
ok=$(grep -c '^ok ' "$work/all.txt" || true)
bad=$(grep -c '^errors ' "$work/all.txt" || true)
skipped=$(grep -c '^skipped ' "$work/all.txt" || true)
echo "validated: $((ok + bad)), with errors: $bad, skipped (period after 31 March 2026): $skipped"
[ "$bad" -eq 0 ]
