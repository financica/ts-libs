#!/usr/bin/env bash
# Validate a rendered tax computation (Inline XBRL on ct-comp 2025) with Arelle:
# XBRL 2.1, Inline XBRL 1.1, XBRL Dimensions and the taxonomy's linkbases.
#
#   scripts/arelle-ct-comp.sh <computation.html> [--standin]
#
# Environment:
#   HMRC_CT_ARELLE          arelleCmdLine (default: ~/.cache/uk-filing/arelle/bin/arelleCmdLine)
#   HMRC_CT_COMP_TAXONOMY   HMRC's CT2025-v1.0.0.zip taxonomy package
#                           (default: ~/.cache/uk-filing/taxonomies/ct-comp/CT2025-v1.0.0.zip)
#
# HMRC does not publish CT2025-v1.0.0.zip: its Software Developers Support Team
# sends it to registered developers, and the old www.hmrc.gov.uk download host
# for earlier versions no longer serves. With the package, this is the
# authoritative check. Without it, --standin validates against a STAND-IN
# built from the published ct-comp 2023 concept schemas: the namespace moved
# to 2025-01-01 and the six full expensing and 50% special rate FYA concepts
# added after the pattern of their super-deduction and SR allowance siblings.
# The stand-in has no linkbases, so it checks XBRL 2.1 and Inline XBRL
# (contexts, units, item and period types, typed dimension members, number
# formats) but NOT hypercube membership or the mandatory items linkbase.
#
# Prints Arelle's messages at warning level and above; exits 1 if any is an
# error. Reads the XBRL specification schemas from Arelle's web cache and,
# on the first run, from www.xbrl.org.
set -euo pipefail

file=${1:?usage: arelle-ct-comp.sh <computation.html> [--standin]}
mode=${2:-}
arelle=${HMRC_CT_ARELLE:-$HOME/.cache/uk-filing/arelle/bin/arelleCmdLine}
cache=$HOME/.cache/uk-filing/taxonomies/ct-comp
package=${HMRC_CT_COMP_TAXONOMY:-$cache/CT2025-v1.0.0.zip}
expected_sha=6a4e33434c3e546d664b7344b4490b87b95d854a41ed232f894d274e1fa8c604

if [ -f "$package" ]; then
	actual=$(sha256sum "$package" | cut -d' ' -f1)
	if [ "$actual" != "$expected_sha" ]; then
		echo "warning: $package has sha256 $actual, not HMRC's CT2025-v1.0.0.zip ($expected_sha)" >&2
	fi
	label="CT2025-v1.0.0"
elif [ "$mode" = "--standin" ]; then
	mirror=$cache/mirror-2023
	for f in ct-comp-2023.xsd ct-comp-types-2023.xsd ct-comp-ref-2023.xsd; do
		if [ ! -f "$mirror/$f" ]; then
			echo "missing $mirror/$f (ct-comp 2023 concept schema, from a published copy of CT2023-v1.0.0)" >&2
			exit 2
		fi
	done
	dtr=$cache/dtr/nonNumeric-2009-12-16.xsd
	if [ ! -f "$dtr" ]; then
		mkdir -p "$(dirname "$dtr")"
		curl -sfL http://www.xbrl.org/dtr/type/nonNumeric-2009-12-16.xsd -o "$dtr.tmp" && mv "$dtr.tmp" "$dtr"
	fi
	package=$cache/ct-comp-2025-standin.zip
	python3 -I - "$mirror" "$dtr" "$package" <<'PY'
import os, re, sys, tempfile, zipfile

mirror, dtr, out = sys.argv[1:4]
old, new = "2023-01-01", "2025-01-01"

def read(name):
    with open(os.path.join(mirror, name), encoding="utf-8") as handle:
        return handle.read()

concepts = read("ct-comp-2023.xsd")
concepts = re.sub(r"<xsd:annotation>\s*<xsd:appinfo>.*?</xsd:appinfo>\s*</xsd:annotation>", "", concepts, count=1, flags=re.S)
concepts = concepts.replace(old, new).replace("ct-comp-2023.xsd", "ct-comp-2025.xsd").replace("ct-comp-types-2023.xsd", "ct-comp-types-2025.xsd")
siblings = {
    "MainPoolTotalExpenditureQualifyingForFullExpensing": "MainPoolTotalExpenditureQualifyingForSuperDeduction",
    "MainPoolTotalFullExpensingAllowance": "MainPoolTotalSuperDeductionAllowance",
    "MainPoolBalancingChargesInRespectOfFullExpensing": "MainPoolBalancingChargesInRespectOfSuperDeduction",
    "SpecialRatePoolTotal50PercentFirstYearAllowanceExpenditure": "SpecialRatePoolTotalSRAllowanceQualifyingExpenditure",
    "SpecialRatePoolTotal50PercentFirstYearAllowance": "SpecialRatePoolTotalSRAllowance",
    "SpecialRatePoolBalancingChargeInRespectOf50PercentFirstYearAllowance": "SpecialRatePoolBalancingChargeInRespectOfSRAllowance",
}
added = []
for name, sibling in siblings.items():
    match = re.search(r'<xsd:element id="ct-comp_%s"[^>]*/>' % re.escape(sibling), concepts)
    if not match:
        sys.exit("sibling concept %s not found" % sibling)
    added.append(match.group(0).replace(sibling, name))
concepts = concepts.replace("</xsd:schema>", "   " + "\n   ".join(added) + "\n</xsd:schema>")
types = read("ct-comp-types-2023.xsd").replace(old, new)
ref = read("ct-comp-ref-2023.xsd").replace(old, new)
entry = """<?xml version="1.0" encoding="UTF-8"?>
<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="http://www.hmrc.gov.uk/schemas/ct/2025-01-01" elementFormDefault="qualified">
   <xsd:import namespace="http://www.hmrc.gov.uk/schemas/ct/comp/2025-01-01" schemaLocation="ct-comp/ct-comp-2025.xsd"/>
   <xsd:import namespace="http://www.hmrc.gov.uk/schemas/ct/comp/ref/2025-01-01" schemaLocation="ct-comp/ct-comp-ref-2025.xsd"/>
</xsd:schema>
"""
root = "ct-comp-2025-standin"
base = root + "/www.hmrc.gov.uk/schemas/ct/comp/2025-01-01/"
meta = """<?xml version="1.0" encoding="UTF-8"?>
<tp:taxonomyPackage xmlns:tp="http://xbrl.org/2016/taxonomy-package" xml:lang="en">
  <tp:identifier>urn:financica:ct-comp-2025-standin</tp:identifier>
  <tp:name>ct-comp 2025 stand-in (2023 concept schemas, no linkbases)</tp:name>
  <tp:version>0</tp:version>
  <tp:entryPoints><tp:entryPoint><tp:name>ct-comp 2025</tp:name>
    <tp:entryPointDocument href="http://www.hmrc.gov.uk/schemas/ct/comp/2025-01-01/ct-comp-2025.xsd"/>
  </tp:entryPoint></tp:entryPoints>
</tp:taxonomyPackage>
"""
catalog = """<?xml version="1.0" encoding="UTF-8"?>
<catalog xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog">
  <rewriteURI uriStartString="http://www.hmrc.gov.uk/schemas/ct/comp/2025-01-01/" rewritePrefix="../www.hmrc.gov.uk/schemas/ct/comp/2025-01-01/"/>
  <rewriteURI uriStartString="http://www.xbrl.org/dtr/type/" rewritePrefix="../www.xbrl.org/dtr/type/"/>
</catalog>
"""
tmp = out + ".tmp"
with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as archive:
    archive.writestr(root + "/META-INF/taxonomyPackage.xml", meta)
    archive.writestr(root + "/META-INF/catalog.xml", catalog)
    archive.writestr(base + "ct-comp-2025.xsd", entry)
    archive.writestr(base + "ct-comp/ct-comp-2025.xsd", concepts)
    archive.writestr(base + "ct-comp/ct-comp-types-2025.xsd", types)
    archive.writestr(base + "ct-comp/ct-comp-ref-2025.xsd", ref)
    archive.write(dtr, root + "/www.xbrl.org/dtr/type/nonNumeric-2009-12-16.xsd")
os.replace(tmp, out)
PY
	label="STAND-IN (ct-comp 2023 schemas renamed to 2025; no linkbases, dimensions unchecked)"
else
	echo "no ct-comp 2025 package at $package: set HMRC_CT_COMP_TAXONOMY to HMRC's CT2025-v1.0.0.zip, or pass --standin" >&2
	exit 2
fi

log=$(mktemp)
trap 'rm -f "$log"' EXIT
"$arelle" --packages "$package" --internetConnectivity=offline --file "$file" --validate \
	--logLevel=warning --logFormat="%(levelname)s|%(messageCode)s|%(message)s" --logFile "$log" >/dev/null 2>&1 || true
echo "taxonomy: $label"
errors=$(grep -c '^ERROR\|^CRITICAL' "$log" || true)
warnings=$(grep -c '^WARNING' "$log" || true)
cat "$log"
echo "errors: $errors, warnings: $warnings"
[ "$errors" -eq 0 ]
