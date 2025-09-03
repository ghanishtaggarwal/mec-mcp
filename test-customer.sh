# Create test-customer.sh - Test your service as a customer would
cat > test-customer.sh << 'EOF'
#!/bin/bash

echo "🧪 Testing your MCP service as a customer would..."

# Set test API key (you can create a real one via the API)
export YOUR_SERVICE_API_KEY="mcp-free-test123-$(date +%s)-demo1234"

echo "🔑 Using test API key: ${YOUR_SERVICE_API_KEY:0:30}..."

# Test MCP server directly
echo "📡 Testing MCP server functionality..."

# This would normally be done by Claude Code, but we'll simulate it
node -e "
import { exec } from 'child_process';
console.log('Testing basic MCP server connection...');
const server = exec('timeout 5s node src/mcp/mcp-server.js', (error, stdout, stderr) => {
  if (error && error.code !== 124) {
    console.error('❌ MCP server failed:', error.message);
  } else {
    console.log('✅ MCP server started successfully');
  }
});
"

echo
echo "🎯 To test with Claude Code:"
echo "1. Set your API key: export YOUR_SERVICE_API_KEY=\"$YOUR_SERVICE_API_KEY\""
echo "2. Add MCP server: claude mcp add my-data-service -- node $(pwd)/src/mcp/mcp-server.js"
echo "3. Test query: claude -p \"Search premium data for AI trends\""
echo
echo "💰 Every successful query = revenue in your database!"

EOF

chmod +x test-customer.sh