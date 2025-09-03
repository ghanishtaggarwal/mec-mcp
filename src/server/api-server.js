cat > src/server/api-server.js << 'EOF'
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import Stripe from 'stripe';
import { v4 as uuidv4 } from 'uuid';
import { RateLimiterMemory } from 'rate-limiter-flexible';
import dotenv from 'dotenv';
import { db } from '../database/db.js';
import { logger } from '../utils/logger.js';

dotenv.config();

const app = express();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json());

// Rate limiting
const rateLimiter = new RateLimiterMemory({
  keyGenerator: (req) => req.ip,
  points: 100, // requests
  duration: 3600, // per hour
});

// Apply rate limiting
const rateLimitMiddleware = async (req, res, next) => {
  try {
    await rateLimiter.consume(req.ip);
    next();
  } catch (rejRes) {
    res.status(429).json({
      error: 'Too many requests',
      resetTime: Math.round(rejRes.msBeforeNext / 1000) || 1,
    });
  }
};

app.use(rateLimitMiddleware);

// Utility functions
function generateApiKey(plan, customerId) {
  const timestamp = Date.now();
  const uuid = uuidv4().slice(0, 8);
  return `${process.env.API_KEY_PREFIX || 'mcp'}-${plan}-${customerId.toString().slice(-6)}-${timestamp}-${uuid}`;
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid token' });
    }
    req.user = user;
    next();
  });
}

// Routes
app.get('/', (req, res) => {
  res.json({
    service: process.env.SERVICE_NAME || 'MCP Data Service',
    version: '1.0.0',
    status: 'healthy',
    description: process.env.DATA_DESCRIPTION || 'Premium data access via MCP',
    timestamp: new Date().toISOString()
  });
});

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: process.env.npm_package_version || '1.0.0'
  });
});

// Customer registration
app.post('/api/register', async (req, res) => {
  try {
    const { email, password, plan = 'free' } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    // Check if customer already exists
    const existingCustomer = await db.findCustomerByEmail(email);
    if (existingCustomer) {
      return res.status(400).json({ error: 'Customer already exists' });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    // Create customer
    const customer = await db.createCustomer(email, passwordHash, plan);

    // Create Stripe customer
    const stripeCustomer = await stripe.customers.create({
      email,
      metadata: { 
        plan,
        internal_customer_id: customer.id.toString()
      }
    });

    // Update customer with Stripe ID
    await db.query(
      'UPDATE customers SET stripe_customer_id = $1 WHERE id = $2',
      [stripeCustomer.id, customer.id]
    );

    // Generate API key
    const apiKey = generateApiKey(plan, customer.id);
    await db.createApiKey(customer.id, apiKey, plan);

    // Generate JWT token
    const token = jwt.sign(
      { customerId: customer.id, email, plan },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    logger.info('Customer registered', { 
      customerId: customer.id, 
      email, 
      plan 
    });

    res.json({
      success: true,
      message: 'Registration successful! Start your 7-day free trial.',
      customer: {
        id: customer.id,
        email: customer.email,
        plan: customer.plan,
        status: customer.status
      },
      apiKey,
      token,
      stripeCustomerId: stripeCustomer.id
    });

  } catch (error) {
    logger.error('Registration error', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Customer login
app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    const customer = await db.findCustomerByEmail(email);
    if (!customer) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    const validPassword = await bcrypt.compare(password, customer.password_hash);
    if (!validPassword) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign(
      { customerId: customer.id, email, plan: customer.plan },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    // Get API key
    const apiKeyResult = await db.query(
      'SELECT key FROM api_keys WHERE customer_id = $1 AND status = $2 ORDER BY created_at DESC LIMIT 1',
      [customer.id, 'active']
    );

    res.json({
      success: true,
      customer: {
        id: customer.id,
        email: customer.email,
        plan: customer.plan,
        status: customer.status
      },
      token,
      apiKey: apiKeyResult.rows[0]?.key
    });

  } catch (error) {
    logger.error('Login error', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Get usage statistics
app.get('/api/usage/:apiKey', async (req, res) => {
  try {
    const { apiKey } = req.params;
    
    // Validate API key
    const keyData = await db.validateApiKey(apiKey);
    if (!keyData) {
      return res.status(400).json({ error: 'Invalid API key' });
    }

    const usageStats = await db.getUsageStats(apiKey);
    const monthlyUsage = await db.getMonthlyUsage(keyData.customer_id);

    res.json({
      customer_plan: keyData.plan,
      monthly_usage: monthlyUsage,
      tool_usage: usageStats,
      last_updated: new Date().toISOString()
    });

  } catch (error) {
    logger.error('Usage stats error', error);
    res.status(500).json({ error: 'Failed to get usage stats' });
  }
});

// Create subscription
app.post('/api/subscribe', authenticateToken, async (req, res) => {
  try {
    const { priceId, paymentMethodId } = req.body;
    const { customerId } = req.user;

    // Get customer details
    const customer = await db.query(
      'SELECT stripe_customer_id FROM customers WHERE id = $1',
      [customerId]
    );

    if (!customer.rows[0]) {
      return res.status(400).json({ error: 'Customer not found' });
    }

    const stripeCustomerId = customer.rows[0].stripe_customer_id;

    // Attach payment method
    await stripe.paymentMethods.attach(paymentMethodId, {
      customer: stripeCustomerId,
    });

    // Create subscription
    const subscription = await stripe.subscriptions.create({
      customer: stripeCustomerId,
      items: [{ price: priceId }],
      default_payment_method: paymentMethodId,
      expand: ['latest_invoice.payment_intent'],
    });

    // Update customer status
    await db.query(
      'UPDATE customers SET status = $1 WHERE id = $2',
      ['active', customerId]
    );

    logger.info('Subscription created', { 
      customerId, 
      subscriptionId: subscription.id 
    });

    res.json({ subscription });

  } catch (error) {
    logger.error('Subscription error', error);
    res.status(500).json({ error: 'Subscription failed' });
  }
});

// Stripe webhook handler
app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    logger.error('Webhook signature verification failed', err);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  // Handle the event
  switch (event.type) {
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      logger.info('Subscription event received', { 
        type: event.type, 
        customerId: event.data.object.customer 
      });
      // Handle subscription changes
      break;
    default:
      logger.info('Unhandled event type', { type: event.type });
  }

  res.json({ received: true });
});

// Error handling middleware
app.use((err, req, res, next) => {
  logger.error('API Error', err);
  res.status(500).json({ error: 'Internal server error' });
});

// Start server
const port = process.env.PORT || 3000;
app.listen(port, () => {
  logger.info(`🚀 API Server running on port ${port}`);
  console.log(`📊 Dashboard: http://localhost:${port}`);
  console.log(`💡 Health check: http://localhost:${port}/health`);
});
EOF