cat > scripts/setup-pinecone.js << 'EOF'
import { Pinecone } from '@pinecone-database/pinecone';
import dotenv from 'dotenv';

dotenv.config();

async function setupPinecone() {
  try {
    const pc = new Pinecone({
      apiKey: process.env.PINECONE_API_KEY
    });

    const indexName = process.env.PINECONE_INDEX_NAME || 'premium-data-index';

    // Check if index already exists
    try {
      const indexStats = await pc.index(indexName).describeIndexStats();
      console.log('✅ Index already exists:', indexName);
      console.log('📊 Current stats:', indexStats);
      return;
    } catch (error) {
      // Index doesn't exist, create it
      console.log('🔄 Creating new index:', indexName);
    }

    // Create index
    await pc.createIndex({
      name: indexName,
      dimension: 1536, // OpenAI text-embedding-ada-002 dimensions
      metric: 'cosine',
      spec: {
        serverless: {
          cloud: 'aws',
          region: 'us-east-1'
        }
      }
    });

    console.log('✅ Pinecone index created successfully!');
    console.log('⏳ Index may take a few minutes to initialize...');

  } catch (error) {
    console.error('❌ Pinecone setup error:', error);
    throw error;
  }
}

setupPinecone()
  .then(() => {
    console.log('🎉 Pinecone setup complete!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('💥 Setup failed:', error);
    process.exit(1);
  });
EOF