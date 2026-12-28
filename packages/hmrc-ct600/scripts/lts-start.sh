#!/usr/bin/env bash
# Install (once) and start HMRC's Local Test Service with the CT600 v3
# artefacts, headless, in the background.
#
#   scripts/lts-start.sh            # install if needed, start, wait for the port
#   scripts/lts-start.sh --stop     # stop a running instance
#
# The LTS is HMRC's downloadable validator ("Local Test Service and LTS update
# manager", gov.uk, LTS 8.4 of December 2026). It checks the GovTalk Body of a
# submission against the CT schema, the CT business rules (Schematron) and the
# IRmark, and runs HMRC's CT calculator. It does not validate the GovTalk
# header or iXBRL attachments ("Corporation Tax online: how to use the test
# service" v1.4a).
#
# The Update Manager that normally installs service artefacts is a GUI; this
# script follows the manual procedure of the LTS Installation Guide section 8
# instead: the CT artefacts listed in https://www.tpvs.hmrc.gov.uk/tools/v2/services.xml
# (term "CT/CT600/2015-2016 v3/1.994") are extracted under RIMArtefacts, their
# Calc.jar replaces LTS/lib/Calc.jar, and the service is registered in
# validatorConfig.xml. Needs java >= 11, curl, unzip and python3.
#
# Environment: LTS_ROOT (default ~/.cache/uk-filing/taxonomies/lts),
# LTS_PORT (default 5665, the LTS default).
set -euo pipefail

root=${LTS_ROOT:-$HOME/.cache/uk-filing/taxonomies/lts}
version=8.4
ct_artefacts=ct_ct600_v1-994.zip
ct_term="CT/CT600/2015-2016 v3/1.994"
port=${LTS_PORT:-5665}
tools="$root/LTS$version/HMRCTools"
pidfile="$root/lts.pid"
log="$root/lts.log"

if [ "${1:-}" = "--stop" ]; then
	if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
		kill "$(cat "$pidfile")"
		rm -f "$pidfile"
		echo "LTS stopped"
	else
		echo "LTS not running"
	fi
	exit 0
fi

mkdir -p "$root"
cd "$root"

download() { # url file
	[ -f "$2" ] || { curl -sfL "$1" -o "$2.tmp" && mv "$2.tmp" "$2"; }
}

download "https://www.tpvs.hmrc.gov.uk/tools/v2/LTS$version.zip" "LTS$version.zip"
if [ ! -d "LTS$version" ]; then
	rm -rf "LTS$version.tmp"
	mkdir "LTS$version.tmp"
	unzip -q "LTS$version.zip" -d "LTS$version.tmp"
	mv "LTS$version.tmp" "LTS$version"
fi

download "https://www.tpvs.hmrc.gov.uk/tools/v2/$ct_artefacts" "$ct_artefacts"
artefacts="$tools/RIMArtefacts/$ct_term"
if [ ! -f "$artefacts/CT-2014-v1-994.xsd" ]; then
	mkdir -p "$artefacts"
	unzip -o -q "$ct_artefacts" -d "$artefacts"
fi
cmp -s "$artefacts/Calc.jar" "$tools/LTS/lib/Calc.jar" || cp "$artefacts/Calc.jar" "$tools/LTS/lib/Calc.jar"

config="$tools/LTS/resources/config/NonConfigurable/validatorConfig.xml"
if ! grep -q 'taxation/CT/5' "$config"; then
	python3 - "$config" "$ct_term" <<'PY'
import sys
path, term = sys.argv[1], sys.argv[2]
text = open(path, encoding="utf-8").read()
service = (
	'\t\t<Service uri="http://www.govtalk.gov.uk/taxation/CT/5">\n'
	"\t\t\t<TotalErrorCap>100</TotalErrorCap>\n"
	"\t\t\t<ValidationType>COMPLETE</ValidationType>\n"
	f"\t\t\t<RIMArtefactsDirectory>{term}</RIMArtefactsDirectory>\n"
	"\t\t</Service>\n"
)
text = text.replace("\t</Envelope>", service + "\t</Envelope>", 1)
open(path, "w", encoding="utf-8").write(text)
PY
fi

if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
	echo "LTS already running (pid $(cat "$pidfile")) on http://localhost:$port/LTS/LTSPostServlet"
	exit 0
fi

export LTS_HOME="$tools/LTS"
# RunLTSStandalone.sh waits for Return after the server exits; feed it nothing.
(cd "$LTS_HOME" && exec sh ./RunLTSStandalone.sh </dev/null >"$log" 2>&1) &
echo $! >"$pidfile"

for _ in $(seq 1 60); do
	if curl -s -o /dev/null "http://localhost:$port/LTS"; then
		echo "LTS running (pid $(cat "$pidfile")); POST submissions to http://localhost:$port/LTS/LTSPostServlet"
		exit 0
	fi
	sleep 1
done
echo "LTS did not start within 60s; see $log" >&2
exit 1
