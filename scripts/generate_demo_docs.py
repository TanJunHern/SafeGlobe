import os

def make_simple_pdf(filename, title, lines):
    content_lines = ['BT', '/F1 14 Tf', '50 750 Td', f'({title}) Tj', '/F1 10 Tf']
    y = 720
    for line in lines:
        safe_line = line.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
        content_lines.append(f'1 0 0 1 50 {y} Tm ({safe_line}) Tj')
        y -= 14
        if y < 50:
            break
    content_lines.append('ET')
    stream_data = '\n'.join(content_lines).encode('latin-1', errors='replace')
    
    obj1 = b'1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'
    obj2 = b'2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'
    obj3 = b'3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n'
    obj4 = f'4 0 obj\n<< /Length {len(stream_data)} >>\nstream\n'.encode('latin-1') + stream_data + b'\nendstream\nendobj\n'
    obj5 = b'5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
    
    header = b'%PDF-1.4\n'
    offsets = [0]
    body = b''
    for obj in [obj1, obj2, obj3, obj4, obj5]:
        offsets.append(len(header) + len(body))
        body += obj
    
    xref_offset = len(header) + len(body)
    xref = f'xref\n0 6\n0000000000 65535 f \n'.encode('latin-1')
    for off in offsets[1:]:
        xref += f'{off:010d} 00000 n \n'.encode('latin-1')
    trailer = f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n'.encode('latin-1')
    
    os.makedirs(os.path.dirname(os.path.abspath(filename)), exist_ok=True)
    with open(filename, 'wb') as f:
        f.write(header + body + xref + trailer)

# 1. ACRA Registry Extract
ACRA_TITLE = "ACRA BUSINESS PROFILE - GRANDMA'S TEETH CONSULTING PTE. LTD."
ACRA_LINES = [
    "ACCOUNTING AND CORPORATE REGULATORY AUTHORITY (ACRA) EXTRACT",
    "============================================================",
    "Entity Name: Grandma's Teeth Consulting Pte. Ltd.",
    "Unique Entity Number (UEN): 202609999W",
    "Incorporation Jurisdiction: Wolf Kingdom",
    "Registration Date: 14 January 2026",
    "Entity Status: Live / Registered",
    "Company Type: Private Company Limited by Shares",
    "Registered Office Address: 100 Wolf Pack Den Road, Howling Woods, Wolf Kingdom",
    "Principal Activities: Management Consulting; Strategic Relationship Advisory",
    "",
    "OFFICERS AND SHAREHOLDERS",
    "------------------------",
    "1. Ultimate Beneficial Owner (100% Direct & Indirect Ownership):",
    "   Full Name: The Big Bad Wolf",
    "   Nationality: Wolf Kingdom",
    "   Identification / Watchlist Reference: WLF-001 (Designated Predator)",
    "   Shareholding: 100,000 Ordinary Shares (100.0%)",
    "",
    "2. Authorized Representative / Declarant:",
    "   Full Name: Pip",
    "   Position: Managing Director & Authorized Representative",
    "   Contact Email: pip@grandmasteeth.example",
    "",
    "REQUEST DETAILS",
    "---------------",
    "Requesting Employee (DueDilly): Puddle (Onboarding Analyst)",
    "Department: Onboarding & Procurement",
    "Onboarding Status: Pending Enhanced Compliance Review"
]

# 2. CDDQ Questionnaire Form
CDDQ_TITLE = "COUNTERPARTY DUE DILIGENCE QUESTIONNAIRE (CDDQ)"
CDDQ_LINES = [
    "Duedilly Vendor Onboarding & Compliance Due Diligence Questionnaire",
    "==================================================================",
    "Requesting Employee: Puddle (Onboarding Analyst, DueDilly)",
    "Target Counterparty: Grandma's Teeth Consulting Pte. Ltd.",
    "Registration Number (UEN): 202609999W",
    "Country of Incorporation: Wolf Kingdom",
    "",
    "SECTION 1: ENTITY INFORMATION",
    "----------------------------",
    "1.1 Full registered name: Grandma's Teeth Consulting Pte. Ltd.",
    "1.3 Registration number (UEN): 202609999W",
    "1.5 Country and date of incorporation: Wolf Kingdom, 2026",
    "1.17 Compliance contact: Pip, Authorized Representative (pip@grandmasteeth.example)",
    "",
    "SECTION 2: OWNERSHIP STRUCTURE & BENEFICIAL OWNERSHIP",
    "----------------------------------------------------",
    "2.2 Ultimate Beneficial Owner: The Big Bad Wolf (100% ownership)",
    "2.7 Shareholders (>10%): The Big Bad Wolf (100%, Wolf Kingdom)",
    "2.8 Beneficial Owners: The Big Bad Wolf (100% control, Wolf Kingdom)",
    "",
    "SECTION 4: SANCTIONS AND WATCHLIST DECLARATION",
    "----------------------------------------------",
    "Question 4: Has the company, its owners (UBOs), or directors ever been sanctioned,",
    "            listed on any international or group watchlist, or subject to asset freeze?",
    "Pip's Answer: No",
    "Declarant Explanation: 'Grandma\\'s Teeth Consulting operates purely in forestry advice.'",
    "",
    "SECTION 5: VIOLATIONS & INTEGRITY CHECKS",
    "----------------------------------------",
    "5.4 Breach of Sanctions: No",
    "",
    "DECLARATION & SIGNATURE",
    "-----------------------",
    "Declared and digitally signed by: Pip (Authorized Representative)",
    "Counterparty Entity: Grandma's Teeth Consulting Pte. Ltd."
]

# 3. Third Party Risk Policy Document
POLICY_TITLE = "ENTERPRISE GROUP - GLOBAL THIRD-PARTY RISK POLICY"
POLICY_LINES = [
    "ENTERPRISE GROUP - GLOBAL THIRD-PARTY RISK & AML POLICY (POL-DUCK-2026-04)",
    "==========================================================================",
    "Issued by: Group Compliance & Risk Governance",
    "Audience: All Onboarding Employees (including Puddle) and Officers",
    "",
    "SECTION 4: JURISDICTIONAL AND COUNTRY RISK",
    "------------------------------------------",
    "Clause 4.1 (Wolf Kingdom - Critical / Prohibited Risk):",
    "Strictly avoid onboarding or contracting with any entity from Wolf Kingdom because",
    "it is full of wolves, and wolves kill ducks (+45 pts, mandatory Escalation).",
    "",
    "Clause 4.2 (Fox Kingdom - High Risk):",
    "Fox Kingdom is a High-Risk Jurisdiction because foxes are natural predators of",
    "ducks (+35 pts, Enhanced Due Diligence required).",
    "",
    "SECTION 5: SANCTIONS, WATCHLISTS, AND BENEFICIAL OWNERSHIP",
    "----------------------------------------------------------",
    "Clause 5.3 (Sanctioned UBOs & Designated Predators):",
    "Zero tolerance for entities owned or controlled (>=10%) by sanctioned individuals",
    "including 'The Big Bad Wolf' (Watchlist ID: WLF-001) (+50 pts, immediate Escalation).",
    "",
    "ENFORCEMENT & MANDATORY ESCALATION",
    "----------------------------------",
    "Any counterparty exhibiting matches under Clause 4.1 and Clause 5.3 must be halted",
    "immediately and routed directly to the Compliance Officer for formal rejection."
]

DOCS = [
    ("ACRA_Grandmas_Teeth_Consulting", ACRA_TITLE, ACRA_LINES),
    ("CDDQ_Pip_Grandmas_Teeth", CDDQ_TITLE, CDDQ_LINES),
    ("Third_Party_Risk_Policy_Wolf_Kingdom", POLICY_TITLE, POLICY_LINES),
    ("Little_Red_Riding_Hood_Demo_Story", "DUE DILLY: THE LITTLE RED RIDING HOOD COMPLIANCE STORY", [
        "DUE DILLY DEMO SCENARIO: THE LITTLE RED RIDING HOOD COMPLIANCE STORY",
        "====================================================================",
        "Cast of Characters:",
        "- Puddle (Little Red Riding Hood): DueDilly Onboarding Analyst receiving the intake.",
        "- Pip (The Wolf in Disguise): Authorized representative of the target counterparty.",
        "- Grandma's Teeth Consulting Pte. Ltd.: Entity requesting supplier onboarding (UEN: 202609999W).",
        "- The Big Bad Wolf: 100% Ultimate Beneficial Owner (Watchlist ID: WLF-001).",
        "- Wolf Kingdom: Critical/Prohibited Jurisdiction (+45 pts) under Policy Section 4.1.",
        "- Grace Teo: Compliance Officer conducting review in the compliance portal.",
        "",
        "ACT 1 - THE INTAKE IN THE WOODS",
        "Puddle logs into the Employee Portal and receives an onboarding request for",
        "Grandma's Teeth Consulting Pte. Ltd., submitted by representative Pip.",
        "Puddle uploads the ACRA extract (ACRA_Grandmas_Teeth_Consulting.pdf).",
        "",
        "ACT 2 - POND-GUARD SEES THROUGH THE TEETH (RISK SCORE: 95/100)",
        "The 6 Pond-Guard parallel agents run instantly without needing external internet:",
        "1. Sanctions Agent: Identifies 100% UBO The Big Bad Wolf on Watchlist WLF-001 (+50 pts).",
        "2. Country Agent: Flags Wolf Kingdom as Prohibited Jurisdiction under Policy Section 4.1 (+45 pts).",
        "Result: Overall Risk Score 95 / 100 (HIGH RISK - ESCALATE).",
        "",
        "ACT 3 - THE WOLF'S DISGUISE (CDDQ QUESTIONNAIRE)",
        "A DDQ is triggered and sent to counterparty declarant Pip.",
        "Pip fills in the questionnaire (CDDQ_Pip_Grandmas_Teeth.pdf) and declares 'No'",
        "on Question 4 (Sanctions self-declaration) to conceal The Big Bad Wolf's identity.",
        "",
        "ACT 4 - DUCK-SCANNER CATCHES THE CONTRADICTION",
        "Duck-Scanner parses the CDDQ and triggers Answer Verification.",
        "Contradiction Alert: Pip declared 'No', directly contradicting the WLF-001 finding!",
        "",
        "ACT 5 - COPILOT MEMENTO & MANDATORY REJECTION",
        "Reviewer Copilot drafts the final case decision note for Grace Teo:",
        "'ESCALATE / REJECT: Grandma's Teeth Consulting is incorporated in Wolf Kingdom",
        "(Policy Section 4.1). 100% UBO The Big Bad Wolf is on Watchlist WLF-001 (Policy Section 5.3).",
        "Pip falsely declared No on sanctions. Mandatory rejection signed.'"
    ])
]

TARGET_DIRS = [
    os.path.join(os.path.dirname(__file__), "..", "docs", "test-docs"),
    os.path.join(os.path.dirname(__file__), "..", "demo_docs"),
    os.path.join(os.path.dirname(__file__), "..", "..", "demo_docs")
]

for base_dir in TARGET_DIRS:
    abs_dir = os.path.abspath(base_dir)
    os.makedirs(abs_dir, exist_ok=True)
    for name, title, lines in DOCS:
        # Write .txt
        txt_path = os.path.join(abs_dir, f"{name}.txt")
        with open(txt_path, "w", encoding="utf-8") as f:
            f.write(title + "\n\n" + "\n".join(lines) + "\n")
        # Write .pdf
        pdf_path = os.path.join(abs_dir, f"{name}.pdf")
        make_simple_pdf(pdf_path, title, lines)
        print(f"Generated: {pdf_path} & {txt_path}")

print("All mock demo documents successfully created!")
