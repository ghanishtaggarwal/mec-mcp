cat > scripts/setup-database.js << 'EOF'
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Client } = pg;

const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 5432,
  user: process.env.DB_USER || 'mcpuser',
  password: process.env.DB_PASSWORD || 'mcppassword',
  database: 'postgres' // Connect to default database first
};

async function setupDatabase() {
  const client = new Client(dbConfig);
  
  try {
    await client.connect();
    console.log('✅ Connected to PostgreSQL');

    // Create database if it doesn't exist
    try {
      await client.query(`CREATE DATABASE ${process.env.DB_NAME || 'mcp_service'}`);
      console.log('✅ Database created');
    } catch (error) {
      if (error.code === '42P04') {
        console.log('✅ Database already exists');
      } else {
        throw error;
      }
    }

    await client.end();

    // Connect to the new database and create tables
    const appClient = new Client({
      ...dbConfig,
      database: process.env.DB_NAME || 'mcp_service'
    });

    await appClient.connect();

    // Create customers table
    await appClient.query(`
      CREATE TABLE IF NOT EXISTS customers (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        stripe_customer_id VARCHAR(255),
        plan VARCHAR(50) DEFAULT 'free',
        status VARCHAR(50) DEFAULT 'trial',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);

    // Create API keys table
    await appClient.query(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id SERIAL PRIMARY KEY,
        key VARCHAR(255) UNIQUE NOT NULL,
        customer_id INTEGER REFERENCES customers(id),
        tier VARCHAR(50) NOT NULL,
        status VARCHAR(50) DEFAULT 'active',
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);

    // Create usage logs table
    await appClient.query(`
      CREATE TABLE IF NOT EXISTS usage_logs (
        id SERIAL PRIMARY KEY,
        customer_id INTEGER REFERENCES customers(id),
        api_key VARCHAR(255),
        tool VARCHAR(100),
        query TEXT,
        results_returned INTEGER,
        cost DECIMAL(10,4),
        timestamp TIMESTAMP DEFAULT NOW()
      );
    `);

    // Create indexes for performance
    await appClient.query(`
      CREATE INDEX IF NOT EXISTS idx_usage_logs_customer_id ON usage_logs(customer_id);
      CREATE INDEX IF NOT EXISTS idx_usage_logs_timestamp ON usage_logs(timestamp);
      CREATE INDEX IF NOT EXISTS idx_api_keys_key ON api_keys(key);
    `);

    console.log('✅ All database tables created successfully');
    await appClient.end();

  } catch (error) {
    console.error('❌ Database setup error:', error);
    throw error;
  }
}

setupDatabase()
  .then(() => {
    console.log('🎉 Database setup complete!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('💥 Setup failed:', error);
    process.exit(1);
  });
EOF