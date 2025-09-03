cat > src/database/db.js << 'EOF'
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

export class Database {
  async query(text, params) {
    try {
      const result = await pool.query(text, params);
      return result;
    } catch (error) {
      console.error('Database query error:', error);
      throw error;
    }
  }

  async createCustomer(email, passwordHash, plan = 'free') {
    const query = `
      INSERT INTO customers (email, password_hash, plan, status)
      VALUES ($1, $2, $3, 'trial')
      RETURNING id, email, plan, status, created_at
    `;
    const result = await this.query(query, [email, passwordHash, plan]);
    return result.rows[0];
  }

  async findCustomerByEmail(email) {
    const query = 'SELECT * FROM customers WHERE email = $1';
    const result = await this.query(query, [email]);
    return result.rows[0];
  }

  async createApiKey(customerId, key, tier) {
    const query = `
      INSERT INTO api_keys (customer_id, key, tier, status)
      VALUES ($1, $2, $3, 'active')
      RETURNING *
    `;
    const result = await this.query(query, [customerId, key, tier]);
    return result.rows[0];
  }

  async validateApiKey(apiKey) {
    const query = `
      SELECT ak.*, c.plan, c.status as customer_status
      FROM api_keys ak
      JOIN customers c ON ak.customer_id = c.id
      WHERE ak.key = $1 AND ak.status = 'active' AND c.status = 'active'
    `;
    const result = await this.query(query, [apiKey]);
    return result.rows[0];
  }

  async logUsage(customerId, apiKey, tool, query, resultsReturned, cost) {
    const logQuery = `
      INSERT INTO usage_logs (customer_id, api_key, tool, query, results_returned, cost)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `;
    const result = await this.query(logQuery, [customerId, apiKey, tool, query, resultsReturned, cost]);
    return result.rows[0];
  }

  async getUsageStats(apiKey, period = '1 month') {
    const query = `
      SELECT 
        COUNT(*) as total_requests,
        SUM(cost) as total_cost,
        AVG(results_returned) as avg_results,
        tool,
        COUNT(tool) as tool_usage_count
      FROM usage_logs
      WHERE api_key = $1 
        AND timestamp >= NOW() - INTERVAL '${period}'
      GROUP BY tool
      ORDER BY tool_usage_count DESC
    `;
    const result = await this.query(query, [apiKey]);
    return result.rows;
  }

  async getMonthlyUsage(customerId) {
    const query = `
      SELECT 
        COUNT(*) as requests_this_month,
        SUM(cost) as cost_this_month
      FROM usage_logs
      WHERE customer_id = $1 
        AND timestamp >= DATE_TRUNC('month', NOW())
    `;
    const result = await this.query(query, [customerId]);
    return result.rows[0];
  }
}

export const db = new Database();
EOF