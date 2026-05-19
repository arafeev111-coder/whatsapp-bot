const fs = require('fs');
const csv = require('csv-parser');
const axios = require('axios');
const dotenv = require('dotenv');

dotenv.config();

const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const WHATSAPP_PHONE_ID = process.env.WHATSAPP_PHONE_ID;
const BATCH_SIZE = 50; // 50 messages per batch
const BATCH_DELAY = 2000; // 2 seconds between batches

const INITIAL_MESSAGE = `Good day, texting you from New Chapter, you left request regarding free consultation regarding TRC in Poland

Are you legally residing in Poland? If yes, what document are you using (Student TRC, Work TRC, Visa, Permit)?`;

async function sendMessage(phoneNumber, message) {
  try {
    const response = await axios.post(
      `https://graph.instagram.com/v18.0/${WHATSAPP_PHONE_ID}/messages`,
      {
        messaging_product: "whatsapp",
        to: phoneNumber,
        type: "text",
        text: { body: message }
      },
      {
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          "Content-Type": "application/json"
        }
      }
    );
    return { success: true, phoneNumber };
  } catch (error) {
    console.error(`❌ Failed to send to ${phoneNumber}:`, error.response?.data?.error?.message || error.message);
    return { success: false, phoneNumber, error: error.message };
  }
}

async function bulkSend(csvFile) {
  const leads = [];
  
  // Parse CSV
  fs.createReadStream(csvFile)
    .pipe(csv())
    .on('data', (row) => {
      leads.push(row);
    })
    .on('end', async () => {
      console.log(`📊 Total leads to send: ${leads.length}`);
      console.log(`⏱️  Estimated time: ${Math.ceil(leads.length / 500)} hours (at 500 leads/hour)`);
      console.log(`\nStarting bulk send...\n`);

      let sent = 0;
      let failed = 0;
      const results = [];

      // Process in batches
      for (let i = 0; i < leads.length; i += BATCH_SIZE) {
        const batch = leads.slice(i, i + BATCH_SIZE);
        
        // Send batch in parallel
        const batchResults = await Promise.all(
          batch.map(lead => sendMessage(lead.phone_number, INITIAL_MESSAGE))
        );

        batchResults.forEach(result => {
          if (result.success) {
            sent++;
            console.log(`✅ Sent to ${result.phoneNumber}`);
          } else {
            failed++;
            console.log(`❌ Failed: ${result.phoneNumber}`);
          }
          results.push(result);
        });

        // Log progress
        console.log(`\n📈 Progress: ${sent + failed}/${leads.length} (${Math.round(((sent + failed) / leads.length) * 100)}%)`);
        
        // Wait before next batch
        if (i + BATCH_SIZE < leads.length) {
          await new Promise(resolve => setTimeout(resolve, BATCH_DELAY));
        }
      }

      // Final report
      console.log(`\n${'═'.repeat(50)}`);
      console.log(`✅ SENT: ${sent}`);
      console.log(`❌ FAILED: ${failed}`);
      console.log(`📊 SUCCESS RATE: ${Math.round((sent / (sent + failed)) * 100)}%`);
      console.log(`${'═'.repeat(50)}`);

      // Save report
      fs.writeFileSync('bulk_send_report.json', JSON.stringify({
        timestamp: new Date().toISOString(),
        total: leads.length,
        sent,
        failed,
        successRate: (sent / (sent + failed) * 100).toFixed(2),
        results
      }, null, 2));

      console.log(`\n📄 Report saved to: bulk_send_report.json`);
    });
}

// Usage: node bulk-send.js leads.csv
const csvFile = process.argv[2];
if (!csvFile) {
  console.log('Usage: node bulk-send.js <csv_file>');
  console.log('CSV format: phone_number,name');
  process.exit(1);
}

bulkSend(csvFile);
