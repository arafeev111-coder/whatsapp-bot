const express = require('express');
const axios = require('axios');
const dotenv = require('dotenv');

dotenv.config();

const app = express();
app.use(express.json());

const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const WHATSAPP_PHONE_ID = process.env.WHATSAPP_PHONE_ID;
const CLAUDE_API_KEY = process.env.CLAUDE_API_KEY;

// Хранилище статуса лидов в памяти (в продакшене - БД)
const leadStates = new Map();

const KNOWLEDGE_BASE = `
SALES PLAYBOOK - Юридические услуги в Польше

Категории услуг:
1. Студенческий ВНЖ (Student TRC)
2. Рабочий ВНЖ (Work TRC)
3. Международная защита
4. Замена водительских прав

Ключевые фразы для горячести:
- urgent, asap, quickly, fast, important, soon, immediately, critical, desperate, help needed, emergency
`;

const QUESTIONS = [
  "Are you legally residing in Poland? If yes, what document are you using (Student TRC, Work TRC, Visa, Permit)?",
  "Why did you decide to contact a lawyer for this matter?",
  "What is your main situation or concern that made you reach out to us?",
  "What's your ideal timeline for resolving this? (ASAP, this week, this month, flexible)"
];

// Отправить сообщение в WhatsApp
async function sendWhatsAppMessage(phoneNumber, message) {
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
    return response.data;
  } catch (error) {
    console.error('WhatsApp send error:', error.response?.data || error.message);
    throw error;
  }
}

// Анализ ответа с помощью Claude
async function analyzeResponse(userMessage, questionIndex) {
  try {
    const systemPrompt = `You are a legal consultation expert for Polish immigration. 
Analyze the user's response to determine:
1. Lead temperature (hot/warm/cold)
2. Key information extracted
3. Next question recommendation

Current question index: ${questionIndex}
KNOWLEDGE BASE:
${KNOWLEDGE_BASE}

Hot lead indicators: urgent, asap, quickly, fast, important, soon, immediately, critical, desperate, help needed, emergency
Warm lead: Clear interest but no urgency
Cold lead: Vague, delayed responses, unclear intent`;

    const response = await axios.post(
      'https://api.anthropic.com/v1/messages',
      {
        model: "claude-opus-4-20250514",
        max_tokens: 300,
        system: systemPrompt,
        messages: [
          {
            role: "user",
            content: `Analyze this response: "${userMessage}". Respond in JSON format: {temperature: 'hot|warm|cold', extracted_info: '...', should_escalate: boolean}`
          }
        ]
      },
      {
        headers: {
          'x-api-key': CLAUDE_API_KEY,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json'
        }
      }
    );

    const textContent = response.data.content.find(c => c.type === 'text');
    const jsonMatch = textContent.text.match(/\{.*\}/s);
    return JSON.parse(jsonMatch[0]);
  } catch (error) {
    console.error('Claude analysis error:', error.message);
    return { temperature: 'unknown', extracted_info: '', should_escalate: false };
  }
}

// Webhook для получения сообщений от WhatsApp
app.post('/webhook', async (req, res) => {
  const message = req.body.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  const phoneNumber = message?.from;
  const userText = message?.text?.body;

  if (!message || !phoneNumber) {
    return res.sendStatus(200);
  }

  console.log(`Message from ${phoneNumber}: ${userText}`);

  // Получить или создать состояние лида
  if (!leadStates.has(phoneNumber)) {
    leadStates.set(phoneNumber, {
      stage: 0,
      temperature: 'unknown',
      responses: [],
      started: Date.now()
    });

    // Начальное сообщение
    const initialMsg = "Good day, texting you from New Chapter, you left request regarding free consultation regarding TRC in Poland\n\n" + QUESTIONS[0];
    await sendWhatsAppMessage(phoneNumber, initialMsg);
  } else {
    const leadState = leadStates.get(phoneNumber);
    
    // Анализ ответа
    const analysis = await analyzeResponse(userText, leadState.stage);
    leadState.responses.push({ question: QUESTIONS[leadState.stage], answer: userText, analysis });
    
    if (analysis.temperature === 'hot') {
      leadState.temperature = 'hot';
    }

    // Переход к следующему вопросу
    leadState.stage++;

    if (leadState.stage < QUESTIONS.length) {
      await sendWhatsAppMessage(phoneNumber, QUESTIONS[leadState.stage]);
    } else {
      // Все вопросы заданы - готово к сейлу
      const escalationMsg = leadState.temperature === 'hot' 
        ? `🔥 HOT LEAD - Ready for sales team immediately\n\nSummary: ${leadState.responses.map(r => r.analysis.extracted_info).join(' | ')}`
        : `LEAD WARM-UP COMPLETE\n\nTemperature: ${leadState.temperature}\nReady to pass to sales.`;
      
      console.log(`\n✅ LEAD ${phoneNumber} READY FOR SALES:`);
      console.log(JSON.stringify(leadState, null, 2));
      
      await sendWhatsAppMessage(phoneNumber, escalationMsg);
    }
  }

  res.sendStatus(200);
});

// Verify webhook
app.get('/webhook', (req, res) => {
  const token = process.env.WEBHOOK_VERIFY_TOKEN || 'test_token';
  if (req.query['hub.verify_token'] === token) {
    res.send(req.query['hub.challenge']);
  } else {
    res.sendStatus(403);
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🤖 WhatsApp Bot running on port ${PORT}`);
  console.log(`Webhook URL: http://localhost:${PORT}/webhook`);
});
