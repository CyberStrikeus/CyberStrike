-- Add per-evidence lead detail to inspection_queue (improvements ②③).
-- { [evidence value]: { requestId?, detail? } } JSON; nullable, additive.
-- Parallel to `evidence`; never part of dedup/examined — enriches the dispatch prompt only.

ALTER TABLE inspection_queue ADD COLUMN leads TEXT;
