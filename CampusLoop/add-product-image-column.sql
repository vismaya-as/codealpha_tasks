-- Run this once in phpMyAdmin > campusloop_db > SQL
ALTER TABLE products
ADD COLUMN image_url VARCHAR(500) NULL AFTER seller_id;
