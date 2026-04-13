# storage-lambda

Supabase-compatible file storage API on your own S3 bucket. Runs on AWS Lambda.

```javascript
import { createStorage } from 'storage-lambda';

const storage = createStorage({
  bucket: process.env.BUCKET_NAME,
  region: process.env.REGION_NAME,
});

export const handler = (event) => storage.handler(event);
```

`@supabase/supabase-js` storage methods work out of the box:

```javascript
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(apiUrl, anonKey);

// Upload
await supabase.storage.from('avatars').upload('profile.jpg', file);

// Download
const { data } = await supabase.storage.from('avatars').download('profile.jpg');

// List
const { data: files } = await supabase.storage.from('avatars').list();

// Signed URL
const { data: { signedUrl } } = await supabase.storage.from('avatars').createSignedUrl('profile.jpg', 3600);

// Delete
await supabase.storage.from('avatars').remove(['profile.jpg']);
```

## How It Works

- Files stored in your S3 bucket (private, presigned URLs only)
- Metadata in PostgreSQL (Aurora DSQL or any PG)
- Authorization via Cedar policies (same model as pgrest-lambda)
- File bytes never touch Lambda — direct browser-to-S3 via presigned URLs
- Upload integrity enforced with Content-MD5 checksums

## Security

Based on [AWS best practices for presigned URLs](https://aws.amazon.com/blogs/compute/securing-amazon-s3-presigned-urls-for-serverless-applications/):

- **Content-MD5 checksums** — S3 rejects uploads that don't match
- **Dynamic expiration** — TTL based on file size, not a fixed window
- **UUID object keys** — user filenames stored in metadata only
- **Scoped IAM** — Lambda role restricted to one bucket

## License

Apache License 2.0
