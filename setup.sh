#Create setup.sh - Complete setup automation
cat > setup.sh << 'EOF'
#!/bin/bash

echo "🚀 Setting up your Monetized MCP Data Service..."

# Colors for output
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Function to print colored output
print_status() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

print_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

print_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

print_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Check prerequisites
print_status "Checking prerequisites..."

# Check Node.js
if ! command -v node &> /dev/null; then
    print_error "Node.js not found. Please install Node.js 18+ from https://nodejs.org/"
    exit 1
fi

NODE_VERSION=$(node --version | cut -d 'v' -f 2 | cut -d '.' -f 1)
if [ "$NODE_VERSION" -lt 18 ]; then
    print_error "Node.js version $NODE_VERSION is too old. Please upgrade to version 18 or higher."
    exit 1
fi

print_success "Node.js $(node --version) found"

# Check PostgreSQL
if ! command -v psql &> /dev/null; then
    print_warning "PostgreSQL not found. Please install PostgreSQL."
    echo "  macOS: brew install postgresql"
    echo "  Ubuntu: sudo apt install postgresql"
    echo "  Windows: Download from https://postgresql.org/"
    read -p "Continue anyway? (y/N): " continue_without_pg
    if [ "$continue_without_pg" != "y" ]; then
        exit 1
    fi
else
    print_success "PostgreSQL found"
fi

# Install dependencies
print_status "Installing Node.js dependencies..."
npm install
if [ $? -eq 0 ]; then
    print_success "Dependencies installed successfully"
else
    print_error "Failed to install dependencies"
    exit 1
fi

# Setup PostgreSQL database (if available)
if command -v psql &> /dev/null; then
    print_status "Setting up PostgreSQL database..."
    
    # Create database user (may fail if exists, that's ok)
    sudo -u postgres createuser mcpuser 2>/dev/null || true
    sudo -u postgres psql -c "ALTER USER mcpuser PASSWORD 'mcppassword';" 2>/dev/null || true
    
    # Run database setup script
    node scripts/setup-database.js
    if [ $? -eq 0 ]; then
        print_success "Database setup completed"
    else
        print_error "Database setup failed"
        exit 1
    fi
else
    print_warning "Skipping database setup - PostgreSQL not available"
fi

# Check environment variables
print_status "Checking environment configuration..."
if [ ! -f .env ]; then
    print_error ".env file not found!"
    echo "Please create .env file with your API keys:"
    echo "  PINECONE_API_KEY=your-key"
    echo "  OPENAI_API_KEY=your-key"
    echo "  STRIPE_SECRET_KEY=your-key"
    exit 1
fi

# Validate critical environment variables
source .env
missing_vars=()

[ -z "$PINECONE_API_KEY" ] && missing_vars+=("PINECONE_API_KEY")
[ -z "$OPENAI_API_KEY" ] && missing_vars+=("OPENAI_API_KEY")
[ -z "$DATABASE_URL" ] && missing_vars+=("DATABASE_URL")

if [ ${#missing_vars[@]} -gt 0 ]; then
    print_error "Missing required environment variables:"
    printf '  %s\n' "${missing_vars[@]}"
    echo "Please update your .env file"
    exit 1
fi

print_success "Environment variables configured"

# Setup Pinecone index
print_status "Setting up Pinecone index..."
node scripts/setup-pinecone.js
if [ $? -eq 0 ]; then
    print_success "Pinecone index setup completed"
else
    print_error "Pinecone setup failed"
    exit 1
fi

# Load sample data
print_status "Loading sample data to Pinecone..."
node scripts/load-sample-data.js
if [ $? -eq 0 ]; then
    print_success "Sample data loaded successfully"
else
    print_warning "Sample data loading failed - you can load your own data later"
fi

# Create logs directory
mkdir -p logs
print_success "Logs directory created"

print_success "🎉 Setup completed successfully!"
echo
echo "📋 Next steps:"
echo "1. Start the API server:     npm run dev"
echo "2. Test the MCP server:      npm run mcp" 
echo "3. View API dashboard:       http://localhost:3000"
echo "4. Check logs in:            ./logs/"
echo
echo "🔑 To test with Claude Code:"
echo "export YOUR_SERVICE_API_KEY=mcp-free-test123-$(date +%s)-demo1234"
echo "claude mcp add my-data-service -- node $(pwd)/src/mcp/mcp-server.js"
echo
print_success "Your monetized MCP service is ready to generate revenue! 💰"

EOF

# Make setup script executable
chmod +x setup.sh