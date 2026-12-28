#!/usr/bin/env bash
# Submit one GovTalk message to a running Local Test Service and print its
# response (a GovTalk message: SuccessResponse with the IRmark receipt, or
# GovTalkErrors with the schema, business-rule, IRmark or calculator errors).
#
#   scripts/lts-submit.sh <message.xml>
#
# Start the LTS first with scripts/lts-start.sh. The LTS Installation Guide
# (LTS 8.4, section 4.3) names the programmatic endpoint: an HTTP POST of the
# file to /LTS/LTSPostServlet with the application/x-binary MIME type.
# Exit status: 0 when the response carries no GovTalkErrors, 2 when it does.
set -euo pipefail
file=${1:?usage: lts-submit.sh <message.xml>}
port=${LTS_PORT:-5665}
response=$(curl -sS --fail -H 'Content-Type: application/x-binary' --data-binary "@$file" "http://localhost:$port/LTS/LTSPostServlet")
printf '%s\n' "$response"
if printf '%s' "$response" | grep -q '<GovTalkErrors\|<Error>'; then
	exit 2
fi
