# Files and media

[backend/src/storage](../backend/src/storage) provides filesystem and S3 drivers. The upload module and avatar feature are the working examples. Product code uses the storage port rather than provider SDKs.

## Local development

The default filesystem driver writes to ignored `backend/.storage`. For S3 behavior, run:

```bash
bun run storage:local:start
bun run dev:backend:s3
bun run test:storage:s3
bun run e2e:webapp:s3
```

Run the backend and tests separately. The scripts start the local SeaweedFS container when needed. `storage:local:stop` preserves its volume. [docker-compose.yml](../docker-compose.yml) defines the image and local access. Local versioning is disabled because it breaks conditional writes.

## Configuration

Use [backend/.env.example](../backend/.env.example) and [backend/src/env.ts](../backend/src/env.ts) for variables and validation. Production requires private S3 storage and HTTPS. Remote endpoints need explicit permission through `PRIVATE_STORAGE_ALLOW_REMOTE_ENDPOINT`.

Before using a provider, check conditional writes on a versioned bucket. Send two PUT requests to one key with `If-None-Match: *`. The second must return 412. Repository tests cannot verify a provider's behavior.

## Uploads and reads

The backend creates an upload ticket for an exact size and content type. The client must preserve its signed headers. Each attempt uses a new key. A repeated PUT to that key returns 412 and does not replace the object.

Finalize checks the stored size and type. Then it decodes the upload and writes a re-encoded copy to a new key. The copy has no metadata, has the EXIF orientation applied, and is at most 512 px on each side. Finalize rejects a file that does not decode as the declared type, a PNG or progressive JPEG with more than 40 megapixels, or a baseline JPEG above the default sharp limit of about 268 megapixels. The avatar points to the copy, and the original upload is deleted. On a versioned bucket, the original stays as a noncurrent version with its metadata, so expire noncurrent versions of `avatars/` with a lifecycle rule. Keep ownership and permissions in PostgreSQL. Create keys on the server and keep personal data out of keys and metadata.

Read private files through short-lived signed URLs. In the browser, fetch the file with CORS and display it as a data URL. A direct signed URL in `img src` conflicts with the filesystem driver's resource policy.

Restrict stored and returned URL schemes explicitly. Use the shared upload schema; unrestricted URL validation can admit executable schemes.

## Deletion and recovery

Avatar changes queue object deletion in the same database transaction. The outbox retries failed deletions after a restart. A second deletion after the old upload URL expires removes late uploads. Run the outbox worker or scheduled drain. Direct database user deletion can still orphan an avatar; it needs a separate deletion workflow. Existing orphaned objects need reconciliation.

The operator configures bucket versioning, retention, backups, and recovery access. The template does not configure or guarantee version retention. Test recovery with the chosen storage service. Recovery restores bytes, not ownership. Back up PostgreSQL separately. Reconciliation must preserve delete markers.

When versioning is enabled, recovery can require removing a delete marker or copying an older version. Use separate operator credentials and verify that expired versions are removed as intended.

## Permissions and CORS

Keep buckets private and scope runtime keys to the application bucket. Allow object PUT, GET/HEAD, and DELETE. Cleanup jobs need DELETE access to the same objects. Keep bucket administration and version recovery on separate operator credentials. Verify provider permissions before relying on version retention.

[browserUploadAllowedHeaders](../backend/src/storage/config.ts) defines upload headers. The local script applies them automatically. Configure the production bucket to allow the webapp origin and these signed upload headers.

Public files require a separate bucket. Do not expose the private media bucket through a public CDN.

## Mobile transfer

Reuse `mobile/src/platform/uploads` for the shared ticket protocol. Keep measuring and sending together through `UploadFileAccess`. Native uses `expo-file-system`; web uses the same blob for size and fetch. Mixing file readers can produce a size that differs from the signed ticket.

Native upload streams the file. Expo Web sends the blob without cookies. Include its origin in production bucket CORS.

Use `avatarImageSource` to display private avatars. Native loads the signed URL; web adds a CORS-compatible header. Native cache keys follow avatar metadata, not the changing signed URL.

Private images can remain in the native disk cache after sign-out. Clear that cache when the product requires local data removal. Do not retry image errors indefinitely.

The mobile picker normalizes photos before requesting a ticket. Keep backend content verification because normalization does not establish trust. Device checks must cover the system picker, native file transfer, and the reachable storage address.
