export class StorageError extends Error {
  constructor(statusCode, error, message) {
    super(message);
    this.statusCode = String(statusCode);
    this.error = error;
  }

  toJSON() {
    return {
      statusCode: this.statusCode,
      error: this.error,
      message: this.message,
    };
  }
}

export function notFound(message) {
  return new StorageError(404, 'Not Found', message);
}

export function unauthorized(message) {
  return new StorageError(401, 'Unauthorized', message);
}

export function forbidden(message) {
  return new StorageError(403, 'Forbidden', message);
}

export function conflict(message) {
  return new StorageError(409, 'Conflict', message);
}

export function badRequest(message) {
  return new StorageError(400, 'Bad Request', message);
}

export function payloadTooLarge(message) {
  return new StorageError(413, 'Payload Too Large', message);
}

export function unsupportedMediaType(message) {
  return new StorageError(415, 'Unsupported Media Type', message);
}
