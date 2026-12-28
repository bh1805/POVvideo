# MEGA_COOK_BACKLOG

Status legend:
- `[ ]` Queued
- `[~]` In Progress (branch/PR open)
- `[x]` Shipped & Verified

## Backlog

- [ ] **COOK-001**: Public Robotics Lab Showcase (`/showcase`) with live metrics, downloadable sample spec, and a 50-hour paid pilot intake form backed by `006_pilot_leads.sql` (applied via Supabase MCP with RLS).
- [ ] **COOK-002**: Collector Onboarding & Biometric/Likeness Release Gate (`007_agreements.sql` + mandatory clickwrap sign-off blocking `/collector` uploads until signed).
- [ ] **COOK-003**: AI Pre-Labeler (`worker/prelabel_worker.py` + `008_ai_drafts.sql`) generating draft action segments via Gemini Vision API with an offline mock test mode so annotators verify drafts instead of tagging from scratch.
- [ ] **COOK-004**: Scene-Diversity & Anti-Repetition Scorer (`worker/diversity_check.py`) flagging near-duplicate frames against a collector's last 20 clips.
- [ ] **COOK-005**: Annotator Calibration Gold-Clip Scorecard & `/admin` Quality Leaderboard.
- [ ] **COOK-006**: Token-Gated Client Delivery Portal (`/client/[token]`) with live synced annotation playback and signed download snippets.
- [ ] **COOK-007**: Playwright E2E Smoke Suite (`web/tests/`) covering login, 50 MB upload validation, annotator keyboard shortcuts, and QA approval.
