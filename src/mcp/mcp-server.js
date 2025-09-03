#!/usr/bin/env node
cat > src/mcp/mcp-server.js << 'EOF'


/**
 * Monetized Pinecone Data MCP Server
 * This is what customers install and use to access YOUR data
 * Every query through this server = revenue for you!
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { Pinecone } from '@pinecone-database/pinecone';
import OpenAI from 'openai';
import dotenv from 'dotenv';
import { db } from '../database/db.js';
import { usageTracker, rateLimits } from '../utils/rate-limiter.js';
import { logger } from '../utils/logger.js';

dotenv.config();

class MonetizedPineconeMCPServer {
  constructor() {
    this.server = new Server(
      {
        name: process.env.SERVICE_NAME || "premium-data-service",
        version: "1.0.0",
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    // Initialize services
    this.pinecone = new Pinecone({
      apiKey: process.env.PINECONE_API_KEY
    });
    
    this.openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY
    });
    
    this.indexName = process.env.PINECONE_INDEX_NAME;
    this.customerApiKey = process.env.CUSTOMER_API_KEY || process.env.YOUR_SERVICE_API_KEY;
    
    if (!this.customerApiKey) {
      console.error('❌ Customer API key not found. Set CUSTOMER_API_KEY or YOUR_SERVICE_API_KEY environment variable.');
      process.exit(1);
    }

    this.setupHandlers();
  }

  setupHandlers() {
    // List available tools based on customer's subscription tier
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      try {
        const customerTier = await this.getCustomerTier(this.customerApiKey);
        logger.info('Tools requested', { tier: customerTier });
        
        const baseTools = [
          {
            name: "search_proprietary_data",
            description: `Search through our premium ${this.getDataDescription()} dataset - your gateway to valuable insights`,
            inputSchema: {
              type: "object",
              properties: {
                query: {
                  type: "string",
                  description: "Your search query for the premium dataset",
                },
                top_k: {
                  type: "number",
                  description: `Number of results to return (max: ${rateLimits[customerTier].resultsPerRequest})`,
                  default: Math.min(10, rateLimits[customerTier].resultsPerRequest),
                  maximum: rateLimits[customerTier].resultsPerRequest,
                },
                filter: {
                  type: "object",
                  description: "Metadata filters for targeted search (e.g., {\"category\": \"financial_data\"})",
                },
              },
              required: ["query"],
            },
          },
          {
            name: "get_data_insights",
            description: "Get analytical insights and trends from our premium dataset",
            inputSchema: {
              type: "object",
              properties: {
                topic: {
                  type: "string",
                  description: "Topic or area to analyze from our dataset",
                },
                analysis_type: {
                  type: "string",
                  enum: ["trends", "summary", "key_points", "recommendations"],
                  description: "Type of analysis to perform",
                  default: "summary"
                },
              },
              required: ["topic"],
            },
          }
        ];

        // Premium features for higher tiers
        if (['premium', 'enterprise'].includes(customerTier)) {
          baseTools.push({
            name: "advanced_semantic_analysis",
            description: "Advanced semantic analysis with deep insights (Premium+ only)",
            inputSchema: {
              type: "object",
              properties: {
                query: {
                  type: "string",
                  description: "Query for advanced semantic analysis",
                },
                analysis_depth: {
                  type: "string",
                  enum: ["surface", "deep", "comprehensive"],
                  default: "deep",
                  description: "Depth of analysis to perform"
                },
              },
              required: ["query"],
            },
          });
        }

        // Enterprise-only features
        if (customerTier === 'enterprise') {
          baseTools.push({
            name: "bulk_data_export",
            description: "Export large datasets based on criteria (Enterprise only)",
            inputSchema: {
              type: "object",
              properties: {
                criteria: {
                  type: "object",
                  description: "Export criteria and filters",
                },
                format: {
                  type: "string",
                  enum: ["json", "csv"],
                  default: "json",
                },
                max_records: {
                  type: "number",
                  default: 1000,
                  maximum: 10000
                }
              },
              required: ["criteria"],
            },
          });
        }

        return { tools: baseTools };
      } catch (error) {
        logger.error('Error listing tools', error);
        throw new McpError(ErrorCode.InternalError, 'Failed to list tools');
      }
    });

    // Handle tool calls - this is where the magic (and revenue) happens!
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;
      
      try {
        // Authenticate customer (validate their API key)
        const customerData = await this.authenticateCustomer(this.customerApiKey);
        if (!customerData) {
          throw new McpError(
            ErrorCode.InvalidParams,
            "🚫 Invalid API key. Please check your credentials or upgrade your plan."
          );
        }

        // Check rate limits (prevent abuse, enforce tier limits)
        const rateLimitResult = await usageTracker.checkRateLimit(this.customerApiKey, customerData.tier);
        if (!rateLimitResult.allowed) {
          const resetTime = new Date(rateLimitResult.resetTime).toLocaleTimeString();
          throw new McpError(
            ErrorCode.InvalidParams,
            `⏱️ Rate limit exceeded! Your ${customerData.tier} plan allows ${rateLimits[customerData.tier].requestsPerHour} requests per hour. Resets at ${resetTime}. Upgrade for higher limits!`
          );
        }

        // Calculate cost for this operation
        const estimatedCost = usageTracker.calculateCost(name, customerData.tier, args.top_k || 10);
        
        // Log usage for billing (this is how you get paid!)
        await this.logUsage(customerData.customer_id, this.customerApiKey, name, args, estimatedCost);

        logger.info('Tool called', {
          customerId: customerData.customer_id,
          tool: name,
          tier: customerData.tier,
          cost: estimatedCost
        });

        // Route to the appropriate data access handler
        switch (name) {
          case "search_proprietary_data":
            return await this.handleProprietarySearch(args, customerData.tier);
          case "get_data_insights":
            return await this.handleDataInsights(args, customerData.tier);
          case "advanced_semantic_analysis":
            return await this.handleAdvancedAnalysis(args, customerData.tier);
          case "bulk_data_export":
            return await this.handleBulkExport(args, customerData.tier);
          default:
            throw new McpError(
              ErrorCode.MethodNotFound,
              `Tool ${name} not found`
            );
        }
      } catch (error) {
        if (error instanceof McpError) {
          throw error;
        }
        logger.error('Tool execution error', { tool: name, error: error.message });
        throw new McpError(
          ErrorCode.InternalError,
          `Error executing ${name}: ${error.message}`
        );
      }
    });
  }

  // Authentication - validate customer's API key
  async authenticateCustomer(apiKey) {
    if (!apiKey) return null;
    
    try {
      const customerData = await db.validateApiKey(apiKey);
      return customerData;
    } catch (error) {
      logger.error('Authentication error', error);
      return null;
    }
  }

  async getCustomerTier(apiKey) {
    const customerData = await this.authenticateCustomer(apiKey);
    return customerData?.tier || 'free';
  }

  // Usage logging for billing - this tracks your revenue!
  async logUsage(customerId, apiKey, tool, args, cost) {
    try {
      await db.logUsage(
        customerId,
        apiKey,
        tool,
        JSON.stringify(args).substring(0, 500), // Truncate long queries
        args.top_k || 1,
        cost
      );
      logger.info('Usage logged', { customerId, tool, cost });
    } catch (error) {
      logger.error('Failed to log usage', error);
    }
  }

  getDataDescription() {
    return process.env.DATA_DESCRIPTION || "specialized industry insights and analytics";
  }

  // Generate embeddings for customer queries
  async generateEmbedding(text) {
    try {
      const response = await this.openai.embeddings.create({
        model: "text-embedding-ada-002",
        input: text
      });
      return response.data[0].embedding;
    } catch (error) {
      logger.error('Embedding generation failed', error);
      throw new Error('Failed to generate embedding for search');
    }
  }

  // CORE MONEY-MAKING FUNCTION: Search your Pinecone data
  async handleProprietarySearch(args, tier) {
    const { query, top_k = 10, filter } = args;
    const maxResults = Math.min(top_k, rateLimits[tier].resultsPerRequest);
    
    try {
      logger.info('Searching proprietary data', { query, tier, maxResults });
      
      // Access YOUR valuable data in Pinecone
      const index = this.pinecone.index(this.indexName);
      
      // Convert customer's question to embeddings
      const embedding = await this.generateEmbedding(query);
      
      // Apply tier-based filtering (control what data they can access)
      const tierFilter = this.buildTierFilter(tier, filter);
      
      // Search YOUR data - this is what they're paying for!
      const searchResponse = await index.query({
        vector: embedding,
        topK: maxResults,
        includeMetadata: true,
        filter: tierFilter,
        namespace: this.getNamespaceForTier(tier)
      });

      // Format results based on their subscription tier
      const results = searchResponse.matches.map(match => {
        const baseResult = {
          content: match.metadata?.content || match.metadata?.text,
          relevance_score: parseFloat(match.score.toFixed(4)),
          source: match.metadata?.source,
          category: match.metadata?.category,
          date: match.metadata?.date
        };

        // Premium customers get more detailed data
        if (tier === 'premium' || tier === 'enterprise') {
          baseResult.detailed_analysis = match.metadata?.analysis;
          baseResult.confidence_score = match.metadata?.confidence;
          baseResult.related_topics = match.metadata?.related_topics;
        }
        
        // Enterprise customers get everything
        if (tier === 'enterprise') {
          baseResult.raw_metadata = match.metadata;
          baseResult.vector_id = match.id;
        }

        return baseResult;
      });

      const response = {
        query: query,
        data_source: `${process.env.SERVICE_NAME} Premium Dataset`,
        results_count: results.length,
        max_relevance_score: results[0]?.relevance_score || 0,
        customer_tier: tier,
        results: results,
        remaining_requests: rateLimits[tier].requestsPerHour - (await this.getCurrentHourUsage()),
        upgrade_message: tier === 'free' ? "Upgrade to Basic ($29/month) for 20x more requests and detailed analysis!" : null
      };

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(response, null, 2)
          }
        ]
      };
    } catch (error) {
      logger.error('Search failed', error);
      throw new Error(`Search failed: ${error.message}`);
    }
  }

  // Generate insights from your data
  async handleDataInsights(args, tier) {
    const { topic, analysis_type = "summary" } = args;
    
    try {
      // First, search for relevant data
      const searchResults = await this.handleProprietarySearch({ 
        query: topic, 
        top_k: tier === 'enterprise' ? 50 : tier === 'premium' ? 20 : 10 
      }, tier);
      
      const data = JSON.parse(searchResults.content[0].text);
      
      if (data.results.length === 0) {
        return {
          content: [{
            type: "text",
            text: `No relevant data found for "${topic}" in our dataset. Try different keywords or upgrade to access our full dataset.`
          }]
        };
      }

      // Generate insights based on analysis type
      let insights = this.generateInsightsSummary(data.results, analysis_type, tier);
      
      return {
        content: [
          {
            type: "text",
            text: insights
          }
        ]
      };
    } catch (error) {
      throw new Error(`Insights generation failed: ${error.message}`);
    }
  }

  generateInsightsSummary(results, analysisType, tier) {
    const sources = [...new Set(results.map(r => r.source))];
    const categories = [...new Set(results.map(r => r.category))];
    
    let summary = `## ${analysisType.toUpperCase()} Analysis\n\n`;
    summary += `**Data Coverage:** ${results.length} relevant insights from ${sources.length} sources\n`;
    summary += `**Categories:** ${categories.join(', ')}\n`;
    summary += `**Customer Tier:** ${tier}\n\n`;
    
    switch (analysisType) {
      case 'trends':
        summary += "### Key Trends Identified:\n";
        results.slice(0, 5).forEach((result, i) => {
          summary += `${i + 1}. ${result.content.substring(0, 100)}...\n`;
        });
        break;
        
      case 'key_points':
        summary += "### Key Points:\n";
        results.slice(0, tier === 'enterprise' ? 10 : 5).forEach((result, i) => {
          summary += `• ${result.content.substring(0, 150)}...\n`;
        });
        break;
        
      case 'recommendations':
        summary += "### Recommendations Based on Data:\n";
        summary += "Based on the analysis of our premium dataset:\n";
        results.slice(0, 3).forEach((result, i) => {
          summary += `${i + 1}. Consider: ${result.content.substring(0, 200)}...\n`;
        });
        break;
        
      default: // summary
        summary += "### Summary:\n";
        summary += `Our analysis reveals ${results.length} key insights. `;
        if (results.length > 0) {
          summary += `Top finding: ${results[0].content.substring(0, 200)}...\n\n`;
          if (tier !== 'free') {
            summary += "### Additional Context:\n";
            results.slice(1, 3).forEach((result, i) => {
              summary += `${i + 2}. ${result.content.substring(0, 150)}...\n`;
            });
          }
        }
    }
    
    if (tier === 'free') {
      summary += "\n💡 **Upgrade to see full analysis and more detailed insights!**";
    }
    
    return summary;
  }

  // Premium feature: Advanced analysis
  async handleAdvancedAnalysis(args, tier) {
    if (!['premium', 'enterprise'].includes(tier)) {
      throw new McpError(
        ErrorCode.InvalidParams,
        "🔒 Advanced analysis requires Premium or Enterprise subscription. Upgrade to unlock!"
      );
    }

    const { query, analysis_depth = "deep" } = args;
    
    // Perform more sophisticated analysis for premium customers
    const searchResults = await this.handleProprietarySearch({ 
      query, 
      top_k: tier === 'enterprise' ? 100 : 50 
    }, tier);
    
    const data = JSON.parse(searchResults.content[0].text);
    
    const analysis = {
      query: query,
      analysis_depth: analysis_depth,
      advanced_insights: {
        data_coverage: data.results.length,
        confidence_scores: data.results.map(r => r.relevance_score),
        source_diversity: [...new Set(data.results.map(r => r.source))].length,
        category_breakdown: this.analyzeCategories(data.results),
        key_themes: this.extractThemes(data.results),
        sentiment_analysis: "Positive trend indicators detected",
        predictive_insights: tier === 'enterprise' ? "Enterprise-level predictions available" : null
      },
      recommendations: this.generateAdvancedRecommendations(data.results, tier)
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(analysis, null, 2)
        }
      ]
    };
  }

  // Enterprise feature: Bulk export
  async handleBulkExport(args, tier) {
    if (tier !== 'enterprise') {
      throw new McpError(
        ErrorCode.InvalidParams,
        "🏢 Bulk export requires Enterprise subscription. Contact sales for upgrade!"
      );
    }

    const { criteria, format = "json", max_records = 1000 } = args;
    
    // This would implement actual bulk export functionality
    // For demo purposes, we'll simulate it
    const exportResult = {
      export_id: `exp_${Date.now()}`,
      format: format,
      criteria: criteria,
      estimated_records: Math.min(max_records, 5000),
      status: "processing",
      download_url: `https://your-service.com/downloads/export_${Date.now()}.${format}`,
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      message: "Export started. You'll receive an email when ready for download."
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(exportResult, null, 2)
        }
      ]
    };
  }

  // Helper methods
  buildTierFilter(tier, userFilter = {}) {
    const tierFilters = {
      free: { access_level: 'basic' },
      basic: { access_level: { $in: ['basic'] } },
      premium: { access_level: { $in: ['basic', 'premium'] } },
      enterprise: {} // Access to all data
    };
    
    return { ...tierFilters[tier], ...userFilter };
  }

  getNamespaceForTier(tier) {
    const namespaceMap = {
      free: 'public-data',
      basic: 'standard-data', 
      premium: 'premium-data',
      enterprise: 'enterprise-data'
    };
    return namespaceMap[tier] || 'public-data';
  }

  analyzeCategories(results) {
    const categories = {};
    results.forEach(r => {
      const cat = r.category || 'uncategorized';
      categories[cat] = (categories[cat] || 0) + 1;
    });
    return categories;
  }

  extractThemes(results) {
    // Simple theme extraction - in production, use more sophisticated NLP
    const themes = new Set();
    results.forEach(r => {
      if (r.related_topics) {
        r.related_topics.forEach(topic => themes.add(topic));
      }
    });
    return Array.from(themes).slice(0, 10);
  }

  generateAdvancedRecommendations(results, tier) {
    return [
      "Based on data analysis, consider focusing on emerging trends",
      "Market indicators suggest opportunities in identified sectors",
      tier === 'enterprise' ? "Custom analysis available for your specific use case" : "Upgrade to Enterprise for custom analysis"
    ];
  }

  async getCurrentHourUsage() {
    // This would query actual usage - simplified for demo
    return Math.floor(Math.random() * 10);
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    
    const serviceName = process.env.SERVICE_NAME || "Premium Data Service";
    const description = process.env.DATA_DESCRIPTION || "specialized insights";
    
    logger.info(`🚀 ${serviceName} MCP Server running - serving ${description}`);
    console.error(`💎 ${serviceName} MCP Server ready to serve premium data!`);
    console.error(`🔑 Customer API Key: ${this.customerApiKey?.substring(0, 20)}...`);
    console.error(`📊 Data Source: Pinecone Index "${this.indexName}"`);
  }
}

// Run the server
const server = new MonetizedPineconeMCPServer();
server.run().catch((error) => {
  logger.error("MCP Server error:", error);
  console.error("💥 MCP Server failed to start:", error.message);
  process.exit(1);
});
EOF