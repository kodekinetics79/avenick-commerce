-- Product technical data sheets are not regulatory certificates. Keeping a
-- first-class type avoids mislabelling ordinary specifications as compliance.
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'DATASHEET';
