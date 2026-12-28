```bash
# 1. Start local Supabase, apply migration, and load seed protocol
supabase start
supabase db reset

# (Alternative: apply SQL directly against an existing Postgres/Supabase DB)
# psql "$DATABASE_URL" -f supabase/migrations/001_init.sql
# psql "$DATABASE_URL" -f supabase/seed.sql

# 2. Install ffmpeg / ffprobe (macOS / Ubuntu)
# macOS: brew install ffmpeg
sudo apt-get update && sudo apt-get install -y ffmpeg

# 3. Set up Python 3.12 virtual environment and install worker dependencies
cd worker
python3.12 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt

# 4. Configure environment variables
cp .env.example .env

# 5. Run offline verification tests
python test_local_qa.py

# 6. Run Auto-QA worker against Supabase + Supabase Storage
python qa_worker.py
# python qa_worker.py --once
# python qa_worker.py --local-input /path/to/raw.mp4 --local-output /path/to/proxy.mp4

# 7. Export approved clips and annotations to Parquet
python export_dataset.py --output-dir ./exports
# python export_dataset.py --output-dir ./exports --include-presigned-urls
```
