// 1. 导入依赖（替换 mysql 为 pg）
const express = require('express');
const { Client } = require('pg'); // 替换 mysql2 为 pg
const cors = require('cors');
const app = express();
const port = 3001;

// 2. 基础配置（保留原有逻辑，放宽跨域适配 Vercel）
app.use(express.json());
app.use(cors({
    origin: '*' // 替换为你的前端域名，或用*适配所有来源
}));

// 3. 数据库连接（替换为 Supabase 连接）
const client = new Client({
    connectionString: 'postgresql://postgres:1576807Wang@@db.unffyffkabzswynzqihw.supabase.co:5432/postgres',
    ssl: { rejectUnauthorized: false } // Supabase 必须开启 SSL
});

// 连接数据库
client.connect()
    .then(() => console.log('✅ Supabase数据库连接成功（english库）'))
    .catch(err => console.error('❌ 数据库连接失败：', err.message));

// 4. 全局常量（保留原有值）
const SINGLE_USER_ID = '3039241';

// ===================== 核心接口 =====================
/**
 * 新增：获取复习单词列表（已掌握+复习次数最少）
 * 请求示例：GET http://localhost:3001/api/vocabulary/review-list?level=4&count=20
 */
app.get('/api/vocabulary/review-list', async (req, res) => {
    const { level, count } = req.query;
    if (!level || !count) {
        return res.json({ code: 400, msg: '等级和数量不能为空' });
    }

    // 核心逻辑：抽取已掌握、按复习次数升序（最少的优先）、按等级筛选
    // 替换占位符：? → $1/$2/$3
    const sql = `
    SELECT v.*, uv.review_count, uv.last_review_time, uv.is_mastered
    FROM vocabulary v
    JOIN user_vocab uv ON v.word = uv.word
    WHERE uv.user_id = $1 
      AND uv.is_mastered = 1 
      AND v.level = $2
    ORDER BY uv.review_count ASC, uv.last_review_time ASC
    LIMIT $3
  `;

    try {
        // 执行查询（PostgreSQL 用 await + client.query）
        const result = await client.query(sql, [SINGLE_USER_ID, Number(level), Number(count)]);
        res.json({ code: 200, msg: '查询成功', data: result.rows }); // 结果在 rows 里
    } catch (err) {
        res.json({ code: 500, msg: '复习单词查询失败', err: err.message });
    }
});

/**
 * 新增：标记单词为未掌握（重置is_mastered=0）
 * 请求示例：POST http://localhost:3001/api/vocabulary/reset-mastered
 * 请求体：{ "word": "vice" }
 */
app.post('/api/vocabulary/reset-mastered', async (req, res) => {
    const { word } = req.body;
    if (!word) {
        return res.json({ code: 400, msg: '单词不能为空' });
    }

    const sql = `
    UPDATE user_vocab 
    SET is_mastered = 0 
    WHERE user_id = $1 AND word = $2
  `;

    try {
        const result = await client.query(sql, [SINGLE_USER_ID, word]);
        if (result.rowCount === 0) { // PostgreSQL 用 rowCount 替代 affectedRows
            return res.json({ code: 404, msg: '该单词记录不存在' });
        }
        res.json({ code: 200, msg: '单词已重置为未掌握' });
    } catch (err) {
        res.json({ code: 500, msg: '重置掌握状态失败', err: err.message });
    }
});

// ========== 原有接口保留（适配 PostgreSQL） ==========
app.get('/api/vocabulary/list', async (req, res) => {
    const { level, keyword, count, unlearned } = req.query;
    let sql = 'SELECT * FROM vocabulary WHERE 1=1';
    let queryParams = [];
    let paramIndex = 1; // 占位符计数

    if (level) {
        sql += ` AND level = $${paramIndex}`;
        queryParams.push(level);
        paramIndex++;
    }

    if (keyword && keyword.trim() !== '') {
        const keywordLike = `%${keyword.trim()}%`;
        sql += ` AND (word LIKE $${paramIndex} OR meaning LIKE $${paramIndex + 1})`;
        queryParams.push(keywordLike, keywordLike);
        paramIndex += 2;
    }

    if (unlearned === 'true') {
        sql += ` AND word NOT IN (SELECT word FROM user_vocab WHERE user_id = $${paramIndex} AND is_mastered = 1)`;
        queryParams.push(SINGLE_USER_ID);
        paramIndex++;
    }

    // PostgreSQL 替换 RAND() 为 RANDOM()
    sql += ' ORDER BY (word_id * RANDOM())';
    if (count) {
        sql += ` LIMIT $${paramIndex}`;
        queryParams.push(Number(count));
    }

    try {
        const result = await client.query(sql, queryParams);
        res.json({ code: 200, msg: '查询成功', data: result.rows });
    } catch (err) {
        res.json({ code: 500, msg: '词汇查询失败', err: err.message });
    }
});

app.get('/api/vocabulary/detail', async (req, res) => {
    const { word } = req.query;
    if (!word) {
        return res.json({ code: 400, msg: '单词不能为空' });
    }

    const sql = `
    SELECT v.*, uv.is_mastered, uv.review_count, uv.last_review_time, uv.note
    FROM vocabulary v
    LEFT JOIN user_vocab uv ON v.word = uv.word AND uv.user_id = $1
    WHERE v.word = $2
  `;

    try {
        const result = await client.query(sql, [SINGLE_USER_ID, word]);
        if (result.rows.length === 0) {
            return res.json({ code: 404, msg: '该单词不存在' });
        }
        res.json({ code: 200, msg: '查询成功', data: result.rows[0] });
    } catch (err) {
        res.json({ code: 500, msg: '详情查询失败', err: err.message });
    }
});

app.post('/api/vocabulary/mark', async (req, res) => {
    const { word, is_mastered } = req.body;
    if (!word || is_mastered === undefined) {
        return res.json({ code: 400, msg: '单词和掌握状态不能为空' });
    }

    // 先检查记录是否存在
    const checkSql = 'SELECT * FROM user_vocab WHERE user_id = $1 AND word = $2';
    try {
        const checkResult = await client.query(checkSql, [SINGLE_USER_ID, word]);

        let sql, params;
        if (checkResult.rows.length > 0) {
            sql = 'UPDATE user_vocab SET is_mastered = $1 WHERE user_id = $2 AND word = $3';
            params = [is_mastered, SINGLE_USER_ID, word];
        } else {
            sql = 'INSERT INTO user_vocab (user_id, word, is_mastered, review_count) VALUES ($1, $2, $3, 0)';
            params = [SINGLE_USER_ID, word, is_mastered];
        }

        await client.query(sql, params);
        res.json({ code: 200, msg: `单词${is_mastered ? '标记为已掌握' : '标记为未掌握'}` });
    } catch (err) {
        res.json({ code: 500, msg: '标记失败', err: err.message });
    }
});

app.post('/api/vocabulary/add-review', async (req, res) => {
    const { word } = req.body;
    if (!word) {
        return res.json({ code: 400, msg: '单词不能为空' });
    }

    // 先检查记录是否存在
    const checkSql = 'SELECT * FROM user_vocab WHERE user_id = $1 AND word = $2';
    try {
        const checkResult = await client.query(checkSql, [SINGLE_USER_ID, word]);

        let sql, params;
        if (checkResult.rows.length > 0) {
            sql = `
        UPDATE user_vocab 
        SET review_count = review_count + 1, last_review_time = NOW() 
        WHERE user_id = $1 AND word = $2
      `;
            params = [SINGLE_USER_ID, word];
        } else {
            sql = `
        INSERT INTO user_vocab (user_id, word, is_mastered, review_count, last_review_time) 
        VALUES ($1, $2, 0, 1, NOW())
      `;
            params = [SINGLE_USER_ID, word];
        }

        await client.query(sql, params);
        res.json({ code: 200, msg: '复习次数+1成功' });
    } catch (err) {
        res.json({ code: 500, msg: '更新复习次数失败', err: err.message });
    }
});

app.get('/api/vocabulary/mastered', async (req, res) => {
    const sql = `
    SELECT v.*, uv.review_count, uv.last_review_time
    FROM vocabulary v
    JOIN user_vocab uv ON v.word = uv.word
    WHERE uv.user_id = $1 AND uv.is_mastered = 1
  `;

    try {
        const result = await client.query(sql, [SINGLE_USER_ID]);
        res.json({ code: 200, msg: '查询成功', data: result.rows });
    } catch (err) {
        res.json({ code: 500, msg: '查询失败', err: err.message });
    }
});

app.post('/api/vocabulary/save-note', async (req, res) => {
    const { word, note } = req.body;
    if (!word || !note) return res.json({ code: 400, msg: '参数不全' });

    // PostgreSQL 替换 ON DUPLICATE KEY UPDATE 为 ON CONFLICT
    const sql = `
    INSERT INTO user_vocab (user_id, word, note)
    VALUES ($1, $2, $3)
    ON CONFLICT (user_id, word) DO UPDATE SET note = $3
  `;

    try {
        await client.query(sql, [SINGLE_USER_ID, word, note]);
        res.json({ code: 200, msg: '笔记保存成功' });
    } catch (err) {
        res.json({ code: 500, msg: '保存失败', err: err.message });
    }
});

app.get('/api/vocabulary/notes', async (req, res) => {
    const { keyword } = req.query;
    let sql = `
        SELECT uv.user_id, uv.word, uv.note, uv.last_review_time, v.meaning
        FROM user_vocab uv
        LEFT JOIN vocabulary v ON uv.word = v.word
        WHERE uv.note IS NOT NULL AND uv.note != ''
    `;
    let queryParams = [];
    let paramIndex = 1;

    // 关键词搜索（匹配单词）
    if (keyword && keyword.trim() !== '') {
        const keywordLike = `%${keyword.trim()}%`;
        sql += ` AND uv.word LIKE $${paramIndex}`;
        queryParams.push(keywordLike);
        paramIndex++;
    }

    // 按最后修改时间倒序（最新的在前）
    sql += ' ORDER BY uv.last_review_time DESC';

    try {
        const result = await client.query(sql, queryParams);
        res.json({ code: 200, msg: '查询成功', data: result.rows });
    } catch (err) {
        res.json({ code: 500, msg: '获取笔记失败', err: err.message });
    }
});

app.post('/api/vocabulary/update-note', async (req, res) => {
    const { word, note } = req.body;
    if (!word || !note) {
        return res.json({ code: 400, msg: '单词和笔记内容不能为空' });
    }

    const sql = `
        UPDATE user_vocab 
        SET note = $1, last_review_time = NOW() 
        WHERE user_id = $2 AND word = $3
    `;

    try {
        const result = await client.query(sql, [note, SINGLE_USER_ID, word]);
        if (result.rowCount === 0) {
            return res.json({ code: 404, msg: '该单词记录不存在' });
        }
        res.json({ code: 200, msg: '笔记更新成功' });
    } catch (err) {
        res.json({ code: 500, msg: '更新笔记失败', err: err.message });
    }
});

app.post('/api/vocabulary/delete-note', async (req, res) => {
    const { word } = req.body;
    if (!word) {
        return res.json({ code: 400, msg: '单词不能为空' });
    }

    const sql = `
        UPDATE user_vocab 
        SET note = NULL, last_review_time = NOW() 
        WHERE user_id = $1 AND word = $2
    `;

    try {
        const result = await client.query(sql, [SINGLE_USER_ID, word]);
        if (result.rowCount === 0) {
            return res.json({ code: 404, msg: '该单词记录不存在' });
        }
        res.json({ code: 200, msg: '笔记删除成功' });
    } catch (err) {
        res.json({ code: 500, msg: '删除笔记失败', err: err.message });
    }
});

// 启动服务（本地测试用，Vercel 部署时会自动忽略）
if (process.env.NODE_ENV !== 'production') {
    app.listen(port, () => {
        console.log(`后端服务启动成功！地址：http://localhost:${port}`);
        console.log(`复习接口测试：http://localhost:${port}/api/vocabulary/review-list?level=4&count=20`);
    });
}

// Vercel Serverless 适配（必须导出 app）
module.exports = app;