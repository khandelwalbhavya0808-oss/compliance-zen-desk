/**
 * Upload limits, shared so the picker offers exactly what the server accepts.
 *
 * The client copy is a courtesy that saves a round trip; the server validates
 * type, size and content signature again on every upload regardless.
 */

export const ACCEPTED_EXTENSIONS = [".pdf", ".docx", ".txt", ".md"] as const;

export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
