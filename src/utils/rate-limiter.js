cat > src/utils/rate-limiter.js << 'EOF'
export const rateLimits = {
  free: { 
    requestsPerHour: 10, 
    resultsPerRequest: 5,
    cost: 0.00
  },
  basic: { 
    requestsPerHour: 100, 
    resultsPerRequest: 20,
    cost: 29.00
  },
  premium: { 
    requestsPerHour: 1000, 
    resultsPerRequest: 100,
    cost: 99.00
  },
  enterprise: { 
    requestsPerHour: 10000, 
    resultsPerRequest: 500,
    cost: 499.00
  }
};

export class UsageTracker {
  constructor() {
    this.usage = new Map();
  }

  getHourKey(apiKey) {
    const now = new Date();
    return `${apiKey}-${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}`;
  }

  async checkRateLimit(apiKey, tier) {
    const hourKey = this.getHourKey(apiKey);
    const usage = this.usage.get(hourKey) || 0;
    const limit = rateLimits[tier].requestsPerHour;
    
    if (usage >= limit) {
      return {
        allowed: false,
        remaining: 0,
        resetTime: new Date(Date.now() + (60 * 60 * 1000))
      };
    }
    
    this.usage.set(hourKey, usage + 1);
    return {
      allowed: true,
      remaining: limit - usage - 1,
      resetTime: new Date(Date.now() + (60 * 60 * 1000))
    };
  }

  calculateCost(tool, tier, resultsCount = 1) {
    const baseCosts = {
      'search_proprietary_data': 0.01,
      'get_data_insights': 0.05,
      'advanced_semantic_analysis': 0.10,
      'bulk_data_export': 1.00
    };
    
    const baseCost = baseCosts[tool] || 0.01;
    const tierMultiplier = tier === 'enterprise' ? 0.8 : tier === 'premium' ? 0.9 : 1.0;
    
    return baseCost * tierMultiplier * Math.max(1, resultsCount / 10);
  }
}

export const usageTracker = new UsageTracker();
EOF