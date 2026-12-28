"""Generate src/generated/frc-<year>.ts from an FRC taxonomy package.

Run with the Python of an Arelle installation (arelle-release 2.47.5):

    <arelle-venv>/bin/python -I scripts/generate-taxonomy.py <FRC-YYYY-Taxonomy-v1.0.0.zip> <YYYY>

It loads the FRS 102 entry point offline (Companies House accounts TIS v6.3:
"Micro-entities (FRS 105) should use the FRS 102 entry point") and writes,
for every item concept of the FRC namespaces in that DTS, its namespace,
period type, item type and balance, and the hypercubes that make a
dimensional context valid for it (XBRL Dimensions 1.0: positive `all` arcs,
inherited down the primary item's domain-member tree, closed, segment).
"""

import json
import sys

from arelle import Cntlr, PackageManager, XbrlConst

package, year = sys.argv[1], sys.argv[2]
entry = f"https://xbrl.frc.org.uk/FRS-102/{year}-01-01/FRS-102-{year}-01-01.xsd"

cntlr = Cntlr.Cntlr(logFileName="logToBuffer")
cntlr.webCache.workOffline = True
PackageManager.init(cntlr)
if PackageManager.addPackage(cntlr, package) is None:
    sys.exit(f"cannot open taxonomy package {package}")
PackageManager.rebuildRemappings(cntlr)
model = cntlr.modelManager.load(entry)
if model is None or not model.qnameConcepts:
    sys.exit(f"cannot load {entry}")

if model.relationshipSet(XbrlConst.notAll).modelRelationships:
    sys.exit("notAll arcs present: the generator does not model exclusions")

namespaces = {}  # uri -> short key


def ns_key(uri):
    if uri not in namespaces:
        namespaces[uri] = len(namespaces)
    return namespaces[uri]


member_sets = []
member_set_index = {}


def member_set(names):
    key = tuple(sorted(names))
    if key not in member_set_index:
        member_set_index[key] = len(member_sets)
        member_sets.append(list(key))
    return member_set_index[key]


def domain_members(rel_set_arcrole, start_rel, seen=None):
    """Usable members reachable from a dimension-domain or domain-member arc."""
    seen = seen if seen is not None else set()
    out = set()
    target = start_rel.toModelObject
    if target in seen:
        return out
    seen = seen | {target}
    if start_rel.isUsable:
        out.add(target.qname.localName)
    for rel in model.relationshipSet(XbrlConst.domainMember, start_rel.consecutiveLinkrole).fromModelObject(target):
        out |= domain_members(XbrlConst.domainMember, rel, seen)
    return out


defaults = {}
for rel in model.relationshipSet(XbrlConst.dimensionDefault).modelRelationships:
    defaults[rel.fromModelObject.qname.localName] = rel.toModelObject.qname.localName

hypercubes = []
hypercube_index = {}
primary_hypercubes = {}  # local name -> set of hypercube ids


def primaries(concept, elr, seen):
    yield concept
    for rel in model.relationshipSet(XbrlConst.domainMember, elr).fromModelObject(concept):
        child = rel.toModelObject
        if child in seen:
            continue
        yield from primaries(child, rel.consecutiveLinkrole, seen | {child})


for has in model.relationshipSet(XbrlConst.all).modelRelationships:
    if not has.isClosed or has.contextElement != "segment":
        sys.exit("only closed segment hypercubes are modelled")
    cube = has.toModelObject
    dims = []
    for hd in model.relationshipSet(XbrlConst.hypercubeDimension, has.consecutiveLinkrole).fromModelObject(cube):
        dim = hd.toModelObject
        if dim.isTypedDimension:
            dims.append([dim.qname.localName, -1])
            continue
        members = set()
        for dd in model.relationshipSet(XbrlConst.dimensionDomain, hd.consecutiveLinkrole).fromModelObject(dim):
            members |= domain_members(XbrlConst.dimensionDomain, dd)
        dims.append([dim.qname.localName, member_set(members)])
    dims.sort()
    key = json.dumps(dims)
    if key not in hypercube_index:
        hypercube_index[key] = len(hypercubes)
        hypercubes.append(dims)
    cube_id = hypercube_index[key]
    root = has.fromModelObject
    for primary in primaries(root, has.linkrole, {root}):
        primary_hypercubes.setdefault(primary.qname.localName, set()).add(cube_id)

# The schemas a micro, small or dormant company's accounts draw on: the core
# financial reporting schema, business and entity information, the directors'
# report (statements, advances to directors) and the country and currency
# member lists. The detailed P&L (dpl), audit and accountants' reports are out
# of scope, and dpl redeclares core local names.
SCHEMAS = ("/fr/" + year + "-01-01/core", "/cd/" + year + "-01-01/business", "/reports/" + year + "-01-01/direp",
           "/cd/" + year + "-01-01/countries", "/cd/" + year + "-01-01/currencies")
concepts = {}

def schema_rank(uri):
    for rank, suffix in enumerate(SCHEMAS):
        if (uri or "").endswith(suffix):
            return rank
    return -1


shadowed = []
for qname, concept in sorted(model.qnameConcepts.items(), key=lambda kv: (schema_rank(kv[0].namespaceURI), kv[0].localName)):
    if schema_rank(qname.namespaceURI) < 0 or not concept.isItem:
        continue
    name = qname.localName
    if name in concepts:
        # A directors' report item that repeats a core local name: the core
        # one wins (the input contract names core concepts by local name).
        shadowed.append(qname.prefix + ":" + name)
        continue
    type_name = concept.typeQname.localName if concept.typeQname else ""
    if concept.isDimensionItem:
        kind = "dimension"
    elif concept.isHypercubeItem:
        continue
    elif concept.isAbstract:
        kind = "member"
    else:
        kind = type_name
    entry_ = [ns_key(qname.namespaceURI), kind]
    if kind not in ("dimension", "member"):
        entry_.append("i" if concept.periodType == "instant" else "d")
        entry_.append({"debit": "D", "credit": "C"}.get(concept.balance, ""))
        entry_.append(sorted(primary_hypercubes.get(name, ())))
    elif kind == "dimension":
        entry_.append(defaults.get(name, ""))
    if kind == "member":
        # Members are shown as column or row headings in the notes.
        entry_.append(concept.label(lang="en") or name)
    concepts[name] = entry_

sys.stderr.write(f"{len(concepts)} concepts, {len(hypercubes)} hypercubes, shadowed: {shadowed}\n")
data = {
    "year": int(year),
    "entryPoint": entry,
    "namespaces": [uri for uri, _ in sorted(namespaces.items(), key=lambda kv: kv[1])],
    "concepts": concepts,
    "hypercubes": hypercubes,
    "memberSets": member_sets,
}

out = sys.stdout
out.write("// Generated by scripts/generate-taxonomy.py from the FRC " + year + " taxonomy package.\n")
out.write("// Do not edit by hand. See README \"Taxonomy data\".\n")
out.write("import type { TaxonomyData } from \"../taxonomy-data.js\";\n\n")
out.write("const data: TaxonomyData = ")
out.write(json.dumps(data, separators=(",", ":")))
out.write(";\n\nexport default data;\n")
