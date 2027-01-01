-- New, empty workspace schema. Do not apply to an existing production database without an explicit migration review.
CREATE TABLE IF NOT EXISTS workspace (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL CHECK (json_valid(data))
);
