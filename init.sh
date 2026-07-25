#!/bin/bash

set -e

echo "🔧 Initializing HTML Live Editor dev environment..."

# Create directories if they don't exist
mkdir -p src assets demo docs

# Install dependencies
echo "Installing npm dependencies..."
npm install

# Initialize git if not already
if [ ! -d ".git" ]; then
    echo "Initializing git repository..."
    git init
    echo "Run 'git add .' and 'git commit -m \"Initial commit\"' to start tracking"
fi

echo ""
echo "✅ Environment ready!"
echo ""
echo "Next steps:"
echo "1. Run 'npm run dev' for development mode"
echo "2. Copy .obsidian/plugins/html-live-editor/* to your vault"
echo "3. Restart Obsidian to enable the plugin"
