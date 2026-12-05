CREATE TRIGGER IF NOT EXISTS accounts_assign_lifecycle_generation
AFTER INSERT ON accounts WHEN NEW.lifecycle_generation IS NULL
BEGIN
  UPDATE accounts SET lifecycle_generation = lower(hex(randomblob(16)))
    WHERE id = NEW.id;
END;
