import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Các cột thời gian là "timestamp không kèm múi giờ": luôn lưu/đọc theo UTC để giờ do
  // database tự điền (defaultNow) và giờ do app ghi khớp nhau; hiển thị đổi sang GMT+7
  // ở giao diện. (Nếu PostgreSQL trên máy chủ để múi giờ VN, thiếu dòng này giờ bị lệch 7 tiếng.)
  options: "-c timezone=UTC",
});

export const db = drizzle(pool, { schema });
