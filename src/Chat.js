import { useState, useEffect, useRef } from 'react'
import ReactMarkdown from 'react-markdown'

const EmailForm = ({ initialData, onSubmit }) => {
    const [to, setTo] = useState(initialData.to || '');
    const [subject, setSubject] = useState(initialData.subject || '');
    const [body, setBody] = useState(initialData.body || '');
    const [signature, setSignature] = useState('');
    const [isSubmitted, setIsSubmitted] = useState(false);

    if (isSubmitted) {
        return <div className="email-form-submitted">Email details submitted! The agent will now process it.</div>;
    }

    return (
        <div className="email-form">
            <h4>Draft Email</h4>
            <div className="form-group">
                <label>To:</label>
                <input type="text" value={to} onChange={e => setTo(e.target.value)} placeholder="Email addresses (comma separated)" />
            </div>
            <div className="form-group">
                <label>Subject:</label>
                <input type="text" value={subject} onChange={e => setSubject(e.target.value)} />
            </div>
            <div className="form-group">
                <label>Message:</label>
                <textarea value={body} onChange={e => setBody(e.target.value)} rows="5" />
            </div>
            <div className="form-group">
                <label>Signature (Optional):</label>
                <input type="text" value={signature} onChange={e => setSignature(e.target.value)} placeholder="e.g. Best, John" />
            </div>
            <div className="form-actions">
                <button onClick={() => {
                    setIsSubmitted(true);
                    onSubmit({ to, subject, body, signature });
                }} className="pointer-button button">Submit to Agent</button>
            </div>
        </div>
    );
};

function Chat({ isAuthenticated, userEmail }) {
    // Chat state and references
    const [messages, setMessages] = useState([])
    const [inputMessage, setInputMessage] = useState('')
    const [isLoading, setIsLoading] = useState(false)
    const [sessionId, setSessionId] = useState(null)
    const messagesEndRef = useRef(null);
    const abortControllerRef = useRef(null);

    // load env variable
    const BASE_URL = process.env.REACT_APP_SERVER_URL

    // send message to the server
    const sendMessage = async (overrideMessage = null) => {
        // check if user is authenticated and message is not empty
        const messageText = typeof overrideMessage === 'string' ? overrideMessage : inputMessage;
        if (!messageText.trim() || !isAuthenticated) return

        try {
            setIsLoading(true)
            // add user message to messages
            setMessages(prev => [...prev, `User: ${messageText}`])

            // clear input message immediately for better UX
            if (typeof overrideMessage !== 'string') {
                setInputMessage('')
            }
            const messageToSend = messageText;


            // create abort controller for the request
            abortControllerRef.current = new AbortController();

            // stream agent response
            const response = await fetch(`${BASE_URL}/api/chat/stream`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    message: messageToSend,
                    sessionId: sessionId
                }),
                signal: abortControllerRef.current.signal
            });

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            // get reader and decoder
            const reader = response.body.getReader();
            const decoder = new TextDecoder();

            // track agent message index
            let agentMessageIndex = -1;
            setMessages(prev => {
                // add agent message placeholderto messages
                const newMessages = [...prev, `Agent: ...`];
                agentMessageIndex = newMessages.length - 1;
                return newMessages;
            })

            // initialize variables
            let fullResponse = '';
            let hasSeenUserMessage = false;
            const userMessageToSend = messageToSend;

            // update agent message helper function
            const updateAgentMessage = (content) => {
                setMessages(prev => {
                    const newMessages = [...prev];
                    newMessages[agentMessageIndex] = `Agent: ${content}`;
                    return newMessages;
                });
            };

            // update error message helper function
            const updateErrorMessage = (error) => {
                setMessages(prev => {
                    const newMessages = [...prev];
                    newMessages[agentMessageIndex] = `Error: ${error}`;
                    return newMessages;
                });
            };

            // stream agent response
            while (true) {
                // read chunk
                const {done, value} = await reader.read();
                if (done) break;

                // decode chunk
                const chunk = decoder.decode(value);
                // split chunk into lines
                const lines = chunk.split('\n');

                // iterate over lines
                for (const line of lines) {
                    // check if line starts with data:
                    if (line.startsWith('data: ')) {
                        try {
                            // parse line without "data: "
                            const data = JSON.parse(line.slice(6));

                            // check if type is connected and sessionId is provided
                            if (data.type === 'connected' && data.sessionId) {
                                // store the session ID for subsequent messages
                                setSessionId(data.sessionId);
                            } else if (data.type === 'chunk' || data.type === 'complete') {
                                // skip if this is the user's message echoed back
                                if (data.content === userMessageToSend && !hasSeenUserMessage) {
                                    hasSeenUserMessage = true;
                                    continue;
                                }
                                fullResponse = data.content;
                                updateAgentMessage(fullResponse);

                                // update session ID if provided in complete response
                                if (data.type === 'complete' && data.sessionId) {
                                    setSessionId(data.sessionId);
                                }
                            } else if (data.type === 'error') {
                                // set error message
                                updateErrorMessage(data.error);
                                break;
                            }
                        } catch (e) {
                            console.error('Error parsing SSE data:', e);
                        }
                    }
                }
            }
        } catch (error) {
            // check if request is aborted
            if (error.name === 'AbortError') {
                console.log('Request aborted');
            } else {
                console.error('Chat error:', error)
                setMessages(prev => [...prev, `Error: ${error.message}`])
            }
        } finally {
            setIsLoading(false)
        }
    }

    // stop streaming button handler
    const stopStreaming = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
        }
        setIsLoading(false);
    }

    useEffect(() => {
        // scroll to bottom of the chat after new message is added
        const scrollToBottom = () => {
            messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
        };
        scrollToBottom();
    }, [messages]);

    // parse and render agent message to inject EmailForm if tag is found
    const renderAgentMessage = (msg) => {
        // strip the 'Agent: ' prefix for rendering
        const content = msg.substring(7); 
        
        const emailFormRegex = /\[EMAIL_FORM\]([\s\S]*?)\[\/EMAIL_FORM\]/;
        const match = content.match(emailFormRegex);
        
        if (match) {
            const beforeForm = content.substring(0, match.index);
            const afterForm = content.substring(match.index + match[0].length);
            
            let formData = {};
            try {
                formData = JSON.parse(match[1]);
            } catch (e) {
                console.error("Failed to parse email form data:", e);
            }
            
            return (
                <div>
                    {beforeForm && <ReactMarkdown>{beforeForm}</ReactMarkdown>}
                    <EmailForm 
                        initialData={formData} 
                        onSubmit={(data) => {
                            const sigText = data.signature ? `\n\n${data.signature}` : '';
                            const prompt = `Please send the following email now:\nTo: ${data.to}\nSubject: ${data.subject}\nContent: ${data.body}${sigText}`;
                            sendMessage(prompt);
                        }} 
                    />
                    {afterForm && <ReactMarkdown>{afterForm}</ReactMarkdown>}
                </div>
            );
        }
        
        return <ReactMarkdown>{content}</ReactMarkdown>;
    };

    return (
        <div className="chat-container">
            <h2>Email Management Chat</h2>

            {!isAuthenticated ? (
                <div className="auth-required">
                    <h3>Authentication Required</h3>
                    <p>Please go to the Home page and authenticate with Gmail to use the chat features.</p>
                </div>
            ) : (
                <>
                    <div className="auth-message">
                        ✓ Authenticated as: {userEmail}
                    </div>

                    <div className="chat-messages">
                        {messages.length === 0 ? (
                            <p>Start chatting to manage your emails.</p>
                        ) : (
                            messages.map((msg, index) => {
                                const isUser = msg.startsWith('User:');
                                return (
                                    <div
                                        key={index}
                                        className="chat-message"
                                        style={{ backgroundColor: isUser ? '#e3f2fd' : '#f5f5f5' }}
                                    >
                                        {isUser ? msg : (
                                            msg === 'Agent: ...' ? (
                                                <div>
                                                    <span>Agent: </span>
                                                    <span className="loading-dots">
                                                        <span>.</span>
                                                        <span>.</span>
                                                        <span>.</span>
                                                    </span>
                                                </div>
                                            ) : (
                                                renderAgentMessage(msg)
                                            )
                                        )}
                                    </div>
                                )
                            })
                        )}
                        <div ref={messagesEndRef} />
                    </div>

                <div className="chat-input-container">
                    <input
                        type="text"
                        value={inputMessage}
                        onChange={(e) => setInputMessage(e.target.value)}
                        onKeyPress={(e) => e.key === 'Enter' && sendMessage()}
                        placeholder="Ask about your emails..."
                        className="chat-input"
                        disabled={isLoading}
                    />
                    {isLoading ? (
                        <button
                            onClick={stopStreaming}
                            className="send-button pointer-button button"
                            style={{ backgroundColor: '#f44366' }}
                        >
                            Stop
                        </button>
                    ) : (
                        <button
                            onClick={sendMessage}
                            disabled={!inputMessage.trim()}
                            className="send-button pointer-button button"
                        >
                            Send
                        </button>
                    )}
                </div>
                </>
            )}
        </div>
    )
}

export default Chat;