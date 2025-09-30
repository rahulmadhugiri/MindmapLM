#!/usr/bin/env node

/**
 * Quick test to verify the assistant fix is working
 */

const TEST_USER_ID = "MiS6qCFc2bbqBVFDuMcxhkLefCZ2";
const TEST_MINDMAP_ID = "6IeIwBzT19nsqaE7fATN";

async function testAssistant() {
  try {
    console.log("🧪 Testing Assistant API fix...\n");
    
    const response = await fetch("http://localhost:3000/api/assistant/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: TEST_USER_ID,
        mindmapId: TEST_MINDMAP_ID,
        prompt: "Test prompt for Hawaii travel",
        topK: 8
      }),
    });

    const data = await response.json();
    
    if (response.ok) {
      console.log("✅ Assistant API is working!");
      console.log("Response:", JSON.stringify(data, null, 2));
    } else {
      console.error("❌ Assistant API failed:");
      console.error("Status:", response.status);
      console.error("Error:", data);
    }
    
  } catch (error) {
    console.error("🚨 Test failed:", error.message);
    
    if (error.code === 'ECONNREFUSED') {
      console.log("💡 Dev server not running. Please run: npm run dev");
    }
  }
}

// Wait for server to start, then test
setTimeout(testAssistant, 3000);
