# Patient documents — storage requirements

Status: **not implemented.** The patient profile's *Documents* tab shows an
empty state on purpose. Uploads are not accepted until the storage described
here exists.

## Why not store files on the server

The backend runs on Render's free web-service tier. Its filesystem is
ephemeral: everything written to disk disappears on each deploy, restart or
idle spin-down. Medical documents stored there would be silently lost, so
local `MEDIA_ROOT` storage must not be used in production, even temporarily.

## Requirements

### 1. Persistent object storage
- S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, or a hospital-hosted
  MinIO), in a region that meets the hospital's data-residency rules.
- Encryption at rest (SSE-S3/SSE-KMS or provider default) and TLS in transit.
- Versioning enabled, so an overwrite or deletion can be recovered.
- Lifecycle/retention rules matching the records-retention policy. Medical
  records usually have a legal minimum retention, so "delete" in the app should
  archive (soft delete), not destroy.
- A private bucket: no public ACLs and no public listing.
- Django integration via `django-storages` (`S3Storage`), configured only from
  environment variables (`AWS_STORAGE_BUCKET_NAME`, keys or an IAM role).

### 2. Data model
A `PatientDocument` table holding the metadata; the file itself lives only in the bucket:
- `patient` (FK), `category` (report, consent, imaging report, discharge letter, other),
  `title`, `document_date`
- `storage_key` (random UUID-based object key, never derived from the patient name or file name)
- `original_filename`, `content_type`, `size_bytes`, `sha256`
- `uploaded_by`, `uploaded_at`, `is_archived`, `archived_by`, `archived_at`

### 3. Access control (same rules as the rest of the record)
- List, download and upload go through the patient's existing scope:
  `rbac.accessible_patients(user)` plus `patients.view_clinical`. A doctor sees
  only documents of assigned patients; an out-of-scope request returns 404.
- Upload requires `patients.edit_clinical` (or a dedicated `documents.upload`
  permission added to `rbac.PERMISSIONS`). Archiving needs `patients.archive`.
- Receptionists: decide explicitly whether administrative documents (for
  example insurance forms) form a separate category they may see. The default is no access.

### 4. Secure retrieval
- Never expose bucket URLs directly. The API checks permissions and then either
  streams the file or returns a **short-lived pre-signed URL** (60–300 s),
  generated per request.
- Send `Content-Disposition: attachment` for anything that is not a
  safe, viewable type, and `X-Content-Type-Options: nosniff`.

### 5. Upload validation
- Size limit (for example 25 MB), enforced both by Django
  (`DATA_UPLOAD_MAX_MEMORY_SIZE` / a validator) and the bucket policy.
- Allow-list of types, checked by **content sniffing** (for example `python-magic`),
  not by extension or the client's `Content-Type`: PDF, PNG, JPEG, DICOM if needed.
- Reject archives, executables, HTML/SVG (script vectors) and Office files with macros.
- Malware scanning (ClamAV or the provider's scanning service) before the document
  becomes visible; keep it in a `pending_scan` state until it is clean.
- Store the SHA-256 for integrity checks and duplicate detection.

### 6. Audit
Log `CREATE` (upload), `READ` (every download or preview), `ARCHIVE` and `RESTORE`
through `audit.utils.log_action`, passing the patient so the entry appears in
the patient's activity trail. Downloads of medical documents are sensitive
reads and must be traceable.

### 7. Operations
- Backups or replication of the bucket, plus a documented and tested restore procedure.
- Keys in Render environment variables only, never in git.
- Monitoring for failed uploads and scan failures.
