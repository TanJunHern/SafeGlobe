# DueDilly: 10-minute presentation script

Target: about 9:10 spoken, which leaves about 50 s buffer. Based on the 34-page PDF.
Speak at a normal pace (about 140 words per minute). Slides 6-8 are one build, so treat them as one slide.

| # | Slide | Time |
|---|-------|------|
| 1 | Title | 0:10 |
| 2 | Video | 0:30 |
| 3 | 1MDB case study | 0:40 |
| 4 | Consequences | 0:20 |
| 5 | Brand | 0:05 |
| 6-8 | Six problems | 0:30 |
| 9 | Problem statement | 0:20 |
| 10 | Once upon a time | 0:25 |
| 11 | D.U.C.K. framework | 0:35 |
| 12 | 4 steps | 0:15 |
| 13 | Stage 1A | 0:25 |
| 14 | Stage 1B | 0:25 |
| 15 | Stage 2A | 0:30 |
| 16 | Stage 2B | 0:25 |
| 19 | Stage 3 | 0:30 |
| 17 | Stage 4 | 0:25 |
| 18 | Six agents | 0:30 |
| 20 | End-to-end flow | 0:20 |
| 21 | How everyone wins | 0:25 |
| 22 | Architecture | 0:20 |
| 23 | Google tools | 0:20 |
| 24 | Benchmark | 0:25 |
| 25 | Roadmap | 0:10 |
| 26 | Close | 0:10 |

Slides 27-34 are backup. Use them only for Q&A.

---

**Slide 1: Title (0:10)**
"Hi everyone. We are team Rojak, Hudzaifah and Jun Hern we are from Singapore and we would like to welome everyone to Singapore, we are in the Banking and Finance track. Now, before we begin I have to ask everyone a very important question, who has never heard heard of red riding hood! I believe everyone has! I will now present to you our edition of The Red Riding Hood.

**Slide 2: Video (0:30)**
*(Play the video. Say nothing. Be ready to speak the moment it ends.)* Wouldn't it be great if we could spot the risks before even entering in the deal?

**Slide 3: 1MDB case study (0:40)**
"Let's see what happens when due diligence fails. Here's a case study, in 2015, reports traced 700 million US dollars from Malaysia's 1MDB fund to a political figure. 

It sparked Singapore to investigate. By February 2016, accounts were seized. By May 2016, BSI Bank Singapore was shut down and fined 13.3 million dollars. A bank, a sovereign fund, and shell companies nobody checked properly."

**Slide 4: Consequences (0:20)**
"The cost lands in three places. 
Brand trust: lost clients and lower credit ratings. 
Legal exposure: criminal and civil penalties and heavy fines. 
Contract risk: broken contracts and being locked out of key markets."
This highlights why 'know your counter party screening' is important against money laundering.

**Slide 5: Brand (0:05)**
"That is why we built DueDilly: making global compliance simple and smart."

**Slides 6-8: Six problems (0:30)**
*(Click through the builds.)*
"So why does this still happen? Six reasons. Missing or mismatched files. Disconnected teams. Slow manual data entry. Human mistakes. Rare, one-off audits. And rules that change faster than people can keep up."

**Slide 9: Problem statement (0:20)**
"Our problem statement: how can we automate background checks for banks, to spot risks early, cut false alarms, and give clear, source-backed reasons that point to threats and recommend next steps?"

**Slide 10: Once upon a time (0:25)**
Let's start our story. Once Upon A time there is Dilly, the mommy duck who is the compliance officer's AI. Pip the counterparty duckling, the vendor or partner. Puddle, the employee duckling, the internal staff. Today these three chase each other over email."

**Slide 11: D.U.C.K. framework (0:35)**
"Our answer is the D.U.C.K. framework. D: Deep due diligence, with multi-agent parallel checks for sanctions and shell entities. U: Unified compliance, connecting Dilly, Pip and Puddle in one system. C: Continuous monitoring, with daily watchlist checks. K: Know your partner, with full risk profiles and a human sign-off."

**Slide 12: 4 steps (0:15)**
"It works in four stages: intake and ID check, background and risk checks, risk scoring and deeper review, and ongoing daily monitoring."

**Slide 13: Stage 1A, sign-in (0:25)**
"Stage one. Users sign in with Google, and role-based access decides what each of the three duck roles can see. The right company details load straight away."

**Slide 14: Stage 1B, form fill (0:25)**
"Puddle uploads a PDF or image. Gemini on Vertex AI reads it and turns it into structured data, and the onboarding form fills itself. The Gmail API sends the request from DueDilly to the counterparty. Zero manual entry."

**Slide 15: Stage 2A, background checks (0:30)**
"Stage two. Six specialist agents built on Google ADK run at the same time: sanctions lists, political exposure, and adverse media. Each finding comes with a quote and a source. What used to take days of searching runs in parallel."

**Slide 16: Stage 2B, supplier Q&A (0:25)**
"Pip gets a guided questionnaire through one secure link, with multilingual help. Document AI and Gemini pull answers straight from the supplier's PDFs. No back-and-forth emails."

**Slide 19: Stage 3, scoring and memos (0:30)**
"Stage three. The key principle: the AI understands, the rules score, a person decides. Gemini reads, but a transparent points matrix sets the score, capped at 100. BigQuery ML surfaces hidden patterns from past reviews, and Gemini drafts a memo that cites the policy rule. Dilly sees exactly why a score is what it is."

**Slide 17: Stage 4, monitoring (0:25)**
"Stage four. Cloud Scheduler and Pub/Sub trigger daily re-checks on watchlisted companies. Crawler agents scan public news, and a triage agent scores new alerts and removes duplicates. The one-off audit becomes a daily watch."

**Slide 18: Six agents (0:30)**
"Here is how the six agents fit together. One orchestrator collects everything and scores it against rules the user sets. Five specialists, covering sanctions, PEP, media, ownership and policy, search through Google Search grounding and Agent Search. Cloud Scheduler runs them on the user's schedule."

**Slide 20: End-to-end flow (0:20)**
"End to end: Dilly fills the form from one upload. Pond-Guard screens in parallel. Duck-Scanner reads the returned PDF. The copilot drafts the note and the officer signs. Crawlers keep watching. AI does the work, a person approves."

**Slide 21: How everyone wins (0:25)**
"Everyone wins. Pip gets step-by-step help in any language. Puddle gets instant autofill and no manual chasing. Dilly gets full visibility, policy-cited memos, and human-in-the-loop tuning. Every review decision makes the model smarter."

**Slide 22: Architecture (0:20)**
"The app runs on Node and Express, with a Python FastAPI agents service. Both run on Cloud Run. Data stays in Firebase, and secrets stay in Secret Manager."

**Slide 23: Google tools (0:20)**
"We use fourteen Google tools: Gemini on Vertex AI, AI Studio, ADK, search grounding, Agent Search, Document AI, BigQuery ML, Pub/Sub, Cloud Scheduler, Cloud Run, Firebase, Secret Manager, Google sign-in, and Antigravity. It is live today on Cloud Run."

**Slide 24: Benchmark (0:25)**
"We tested it. 6,600 API requests with zero errors. 200 concurrent users, still zero errors, and about 390 milliseconds median. On 800 sample reviews, rules alone caught 36 percent of risky cases. Our boosted-trees model caught 64 percent, which is 75 percent higher recall. This is synthetic data, and the AI only suggests. A person still decides."

**Slide 25: Roadmap (0:10)**
"Next: privacy-first checks with zero-knowledge proofs, so vendors can prove compliance without sharing raw files."

**Slide 26: Close (0:10)**
"DueDilly: get your ducks in a row. The live demo link is on screen. Thank you. Happy to take questions."

---

## Notes

- **Slide order:** in the PDF, slide 17 (Stage 4) comes before slide 19 (Stage 3), with the agents slide between them. I scripted them in the order 19, 17, 18 because the stages read better that way. I'd recommend reordering the PDF to 19, 17, 18. If you keep the PDF order, swap those three paragraphs.
- **Slide 23:** it says "Fourteen Google tools", but the Gmail API is also on the slide, so the list shows 15. Count it before you say "fourteen".
- **Slide 21:** it says every review decision tunes BigQuery ML. The README says the model only gives suggestions and never changes a score. Say "tunes suggestions" if you want to match the README.
- **If you run over:** drop slides 12 and 25, which saves about 25 s.
- **If asked for the demo:** the 3-minute video and the repo link are on slide 27.
