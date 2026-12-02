-- 3号：粮价改为"公开报价＋审核录入"（组长2026-12-02口径）。
-- 不修改003已建表，用增量 ALTER 扩展；可重复执行前请先检查列是否存在。
-- 来源可追溯、可比序列、审核状态、上一有效报价基准。
ALTER TABLE t_market_price
  ADD COLUMN grain_type VARCHAR(50) NULL COMMENT '品种（可比性判断）',
  ADD COLUMN grade VARCHAR(30) NULL COMMENT '品种等级（显式录入，不自动映射一级）',
  ADD COLUMN price_type VARCHAR(30) NULL COMMENT '价格类型：现货/期货/收购价/批发价/零售价',
  ADD COLUMN region VARCHAR(80) NULL COMMENT '报价地区，全国参考价填"全国"',
  ADD COLUMN source_url VARCHAR(500) NULL COMMENT '公开报价原文链接，出处可追溯',
  ADD COLUMN quote_date DATE NULL COMMENT '报价日期（区别于录入时间）',
  ADD COLUMN audit_status VARCHAR(20) NOT NULL DEFAULT 'approved' COMMENT '审核状态 pending/approved/rejected',
  ADD COLUMN audit_by BIGINT NULL COMMENT '审核人',
  ADD COLUMN audit_time DATETIME NULL COMMENT '审核时间',
  ADD COLUMN enter_time DATETIME NULL COMMENT '录入时间',
  ADD COLUMN comparable_key VARCHAR(300) NULL COMMENT '可比序列键：品种|等级|单位|来源|价格类型|地区',
  ADD COLUMN baseline_price_id BIGINT NULL COMMENT '上一有效报价ID',
  ADD COLUMN baseline_time DATETIME NULL COMMENT '基准报价日期',
  ADD COLUMN change_status VARCHAR(20) NOT NULL DEFAULT 'computed' COMMENT '涨跌幅状态 computed/unavailable',
  ADD INDEX idx_price_comparable (comparable_key, quote_date),
  ADD INDEX idx_price_audit (audit_status);
