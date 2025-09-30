// Test script to verify behavior tracking is working
// Run this in browser console after interacting with cards

// Check if behavior events are being logged (NEW: subcollection structure)
console.log("🔍 Checking behavior events subcollection...");
firebase.firestore()
  .collection('users')
  .doc(firebase.auth().currentUser.uid)
  .collection('mindmaps')
  .doc('YOUR_MAP_ID_HERE') // Replace with your actual map ID
  .collection('behavior')
  .orderBy('at', 'desc')
  .limit(10)
  .get()
  .then(snap => {
    const events = snap.docs.map(doc => doc.data());
    if (events.length > 0) {
      console.log("✅ Latest behavior events:", events);
    } else {
      console.log("❌ No behavior events found. Try interacting with cards first.");
    }
  })
  .catch(err => console.error("Error:", err));

// Check if cards have behavior flags
console.log("🔍 Checking card behavior flags...");
firebase.firestore()
  .collection('users')
  .doc(firebase.auth().currentUser.uid)
  .collection('mindmaps')
  .doc('YOUR_MAP_ID_HERE') // Replace with your actual map ID
  .get()
  .then(doc => {
    if (doc.exists) {
      const cards = doc.data().cards || [];
      const cardsWithBehavior = cards.filter(c =>
        c.isPinned !== undefined ||
        c.isExpanded !== undefined ||
        c.isVisible !== undefined ||
        c.interactedAt !== undefined
      );
      console.log(`✅ Found ${cardsWithBehavior.length}/${cards.length} cards with behavior flags:`, cardsWithBehavior);
    } else {
      console.log("❌ No mindmap found");
    }
  })
  .catch(err => console.error("Error:", err));
