cat > scripts/load-sample-data.js << 'EOF'
import { Pinecone } from '@pinecone-database/pinecone';
import OpenAI from 'openai';
import dotenv from 'dotenv';

dotenv.config();

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const sampleData = [
  {
    content: "Artificial Intelligence market analysis shows 67% growth in enterprise adoption during Q4 2024. Key drivers include automation initiatives and cost reduction strategies.",
    source: "Tech Industry Report 2024",
    category: "market_analysis",
    access_level: "basic"
  },
  {
    content: "Tesla's Q4 2024 earnings exceeded analyst expectations by 23%, primarily driven by Model Y international sales expansion and Supercharger network revenue.",
    source: "Financial Analysis Database",
    category: "financial_data", 
    access_level: "premium"
  },
  {
    content: "Cryptocurrency regulatory framework updates indicate 15 new compliance requirements for DeFi protocols, effective January 2025.",
    source: "Regulatory Intelligence Service",
    category: "regulatory_updates",
    access_level: "enterprise"
  },
  {
    content: "Cloud infrastructure spending reached $75B in Q4 2024, with 45% allocated to AI/ML workloads and data processing services.",
    source: "Cloud Market Research",
    category: "technology_trends",
    access_level: "premium"
  },
  {
    content: "Supply chain optimization through AI resulted in 31% cost reduction for manufacturing companies, with implementation costs recovered within 8 months.",
    source: "Manufacturing Intelligence Report",
    category: "industry_insights",
    access_level: "basic"
  }
];

async function generateEmbedding(text) {
  try {
    const response = await openai.embeddings.create({
      model: "text-embedding-ada-002",
      input: text
    });
    return response.data[0].embedding;
  } catch (error) {
    console.error('Error generating embedding:', error);
    throw error;
  }
}

async function loadSampleData() {
  try {
    const pc = new Pinecone({
      apiKey: process.env.PINECONE_API_KEY
    });

    const index = pc.index(process.env.PINECONE_INDEX_NAME);
    
    console.log('🔄 Loading sample data...');
    
    const vectors = [];
    
    for (let i = 0; i < sampleData.length; i++) {
      const doc = sampleData[i];
      console.log(`📝 Processing document ${i + 1}/${sampleData.length}`);
      
      const embedding = await generateEmbedding(doc.content);
      
      vectors.push({
        id: `sample_doc_${i}`,
        values: embedding,
        metadata: {
          content: doc.content,
          source: doc.source,
          category: doc.category,
          access_level: doc.access_level,
          date: new Date().toISOString().split('T')[0],
          type: 'sample_data'
        }
      });
    }

    await index.upsert(vectors);
    console.log('✅ Sample data loaded successfully!');
    
    // Test query
    const testEmbedding = await generateEmbedding("AI market trends");
    const results = await index.query({
      vector: testEmbedding,
      topK: 3,
      includeMetadata: true
    });
    
    console.log('🔍 Test query results:');
    results.matches.forEach((match, i) => {
      console.log(`  ${i + 1}. Score: ${match.score.toFixed(4)}`);
      console.log(`     Content: ${match.metadata.content.substring(0, 100)}...`);
    });

  } catch (error) {
    console.error('❌ Data loading error:', error);
    throw error;
  }
}

loadSampleData()
  .then(() => {
    console.log('🎉 Sample data loading complete!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('💥 Loading failed:', error);
    process.exit(1);
  });
EOF