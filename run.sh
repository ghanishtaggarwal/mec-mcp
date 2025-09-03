# Create run.sh - Quick start script
cat > run.sh << 'EOF'
#!/bin/bash

echo "🚀 Starting your Monetized MCP Data Service..."

# Check if setup has been run
if [ ! -d "node_modules" ]; then
    echo "❌ Dependencies not installed. Run ./setup.sh first"
    exit 1
fi

if [ ! -f ".env" ]; then
    echo "❌ .env file not found. Run ./setup.sh first"
    exit 1
fi

# Load environment variables
source .env

echo "✅ Starting API Server on port ${PORT:-3000}"
echo "✅ MCP Server configured for ${SERVICE_NAME:-My Data Service}"
echo "✅ Data source: ${PINECONE_INDEX_NAME:-premium-data-index}"
echo

# Start both servers concurrently
npm run dev-all

EOF

chmod +x run.sh