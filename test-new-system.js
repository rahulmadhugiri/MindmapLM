#!/usr/bin/env node

/**
 * Test the new embedding-based routing system
 */

const TEST_USER_ID = "MiS6qCFc2bbqBVFDuMcxhkLefCZ2";
const TEST_MINDMAP_ID = "6IeIwBzT19nsqaE7fATN";

async function testNewSystem() {
  console.log("🧪 Testing NEW Embedding-Based Routing System...\n");
  
  try {
    const response = await fetch("http://localhost:3000/api/assistant/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: TEST_USER_ID,
        mindmapId: TEST_MINDMAP_ID,
        prompt: "Tell me about vegetarian food options in Hawaii",
        topK: 8
      }),
    });

    if (response.ok) {
      const data = await response.json();
      console.log("✅ SUCCESS! New system working!");
      console.log(`📋 Operation: ${data.operation}`);
      console.log(`📊 Cards Updated: ${data.cardsUpdated}`);
      console.log(`🔗 Edges Added: ${data.edgesAdded}`);
      console.log(`📝 Summary: ${data.summary}`);
      console.log(`🔍 Retrieved Nodes: ${data.retrievedNodes}`);
      
      if (data.retrieved) {
        console.log("\n📚 Context Retrieved:");
        data.retrieved.forEach((node, i) => {
          console.log(`  ${i+1}. ${node.nodeId} (${node.score}): ${node.text}`);
        });
      }
      
    } else {
      const errorData = await response.json();
      console.error("❌ API Error:");
      console.error("Status:", response.status);
      console.error("Error:", errorData);
    }
    
  } catch (error) {
    console.error("🚨 Test failed:", error.message);
    
    if (error.code === 'ECONNREFUSED') {
      console.log("💡 Make sure dev server is running on port 3001");
      console.log("   Run: npm run dev");
    }
  }
}

console.log("🎯 Embedding-Based Routing Test");
console.log("================================");
console.log("Expected behavior:");
console.log("✅ No more JSON parsing errors");
console.log("✅ No more Firestore undefined errors");
console.log("✅ Intelligent routing based on similarity");
console.log("✅ Creates children/siblings/updates based on content overlap\n");

testNewSystem();
