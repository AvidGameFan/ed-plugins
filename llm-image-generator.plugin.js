/* 
 * LLM Prompt Generator Plugin
 *
 * v.1.3.0 last updated: 12/12/2026
 * By Gary W.
 *
 * Free to use with the CMDR2 Stable Diffusion UI.
 * 
 * This plugin adds an LLM button next to the prompt history dropdown.
 * Clicking the button calls a localhost:5000 API to generate detailed prompts
 * and inserts the result into the prompt field.
 * 
 * http://localhost:5000 is the default URL for Oobabooga text generation web UI. Turn on "Openai" extension in Oobabooga settings.
 * http://localhost:11434 is the default URL for Ollama.  Need to specify model name in settings (e.g., "llama2", "mistral").  Ollama 
 * must be running locally and will not work on a different machine than the ED server.
 * http://localhost:1234 is the default URL for LM Studio.
 * 
 */

//needs to be outside of the wrapper, as the input items are in the main UI.
//These initial values can be overwritten upon startup -- do not rely on these as defaults.
var LLMSettings = {
    apiUrl: "",  // Base URL with port (e.g., "http://127.0.0.1:5000"), not including "/v1/completions"
    model: ""    // Model name for Ollama (e.g., "llama2", "mistral"). Optional - only needed for Ollama.
};

(function() { 
    "use strict";

    // Configuration
    const config = {
        // apiEndpoint is resolved dynamically based on current host, forcing port 5000
        timeout: 90000, // 90 seconds
        maxRetries: 2
    };

    function resolveApiEndpoint() {
        // Check if custom URL is set in settings
        if (LLMSettings.apiUrl && LLMSettings.apiUrl.trim() !== "") {
            const baseUrl = LLMSettings.apiUrl.trim();
            // Remove trailing slash if present
            const cleanUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
            return cleanUrl + '/v1/completions';
        }
        
        // Fallback to existing logic
        try {
            const protocol = window.location.protocol || 'http:';
            const hostname = window.location.hostname || '127.0.0.1';
            return protocol + '//' + hostname + ':5000' + '/v1/completions';
        } catch (e) {
            return 'http://127.0.0.1:5000/v1/completions';   //If your LLM service is at a different URL, change this.
        }
    }

    // Create the LLM button
    function createLLMButton() {
        const llmButton = document.createElement('button');
        llmButton.id = 'llm_prompt_generator';
        llmButton.className = 'btn btn-primary';
        llmButton.innerHTML = '<i class="fa-solid fa-robot"></i> LLM';
        llmButton.title = 'Generate detailed prompt using LLM';
        llmButton.style.cssText = `
            padding: 6px 12px;
            font-size: 12px;
            height: auto;
            display: inline-flex;
            align-items: center;
            gap: 5px;
        `;
        
        llmButton.addEventListener('click', onLLMButtonClick);
        return llmButton;
    }

    // Create the prompt type dropdown
    function createPromptTypeDropdown() {
        const dropdown = document.createElement('select');
        dropdown.id = 'llm_prompt_type';
        dropdown.title = 'Select prompt generation type';
        // dropdown.style.cssText = `
        //     margin-left: 5px;
        //     padding: 4px 8px;
        //     font-size: 12px;
        //     height: auto;
        //     border: 1px solid #ccc;
        //     border-radius: 4px;
        //     background-color: white;
        //     min-width: 100px;
        // `;
        
        // Add options for each prompt type
        Object.keys(promptTypes).forEach(typeKey => {
            const option = document.createElement('option');
            option.value = typeKey;
            option.textContent = promptTypes[typeKey].name;
            option.title = promptTypes[typeKey].description;
            dropdown.appendChild(option);
        });
        
        return dropdown;
    }

    // Create a container to wrap the LLM button and dropdown
    function createLLMContainer() {
        const container = document.createElement('div');
        container.id = 'llm_prompt_container';
        container.style.cssText = `
            display: inline-flex;
            align-items: center;
            gap: 5px;
            margin-left: 10px;
            flex-wrap: nowrap;
            white-space: nowrap;
        `;
        
        const llmButton = createLLMButton();
        const promptTypeDropdown = createPromptTypeDropdown();
        
        container.appendChild(llmButton);
        container.appendChild(promptTypeDropdown);
        
        return container;
    }

    // Insert the LLM container next to the prompt history dropdown if present,
    // otherwise append it after the negative prompt section
    function insertLLMButton() {
        if (document.querySelector('#llm_prompt_generator')) return;
        const promptHistoryDropdown = document.querySelector('#prompt_history');
        const llmContainer = createLLMContainer();
        
        if (promptHistoryDropdown) {
            // Insert container after the prompt history dropdown
            promptHistoryDropdown.parentNode.insertBefore(llmContainer, promptHistoryDropdown.nextSibling);
            console.log('LLM Prompt Generator container added next to prompt history');
            return;
        }
        // Fallback: place after negative prompt section
        try {
            const negField = (typeof negativePromptField !== 'undefined' && negativePromptField)
                ? negativePromptField
                : document.querySelector('#negative_prompt');
            if (negField && negField.parentNode && negField.parentNode.parentNode) {
                negField.parentNode.parentNode.insertBefore(llmContainer, null);
                console.log('LLM Prompt Generator container added after negative prompt');
            }
        } catch (e) {
            // noop
        }
    }

    // Click handler for the LLM button
    async function onLLMButtonClick() {
        const promptField = document.querySelector('#prompt');
        if (!promptField) {
            showNotification('Prompt field not found', 'error');
            return;
        }

        // Get selected prompt type from dropdown
        const promptTypeDropdown = document.querySelector('#llm_prompt_type');
        const selectedPromptType = promptTypeDropdown ? promptTypeDropdown.value : 'enhance';
        const typeConfig = promptTypes[selectedPromptType];

        // Get current prompt as context
        const currentPrompt = promptField.value.trim();
        
        // Check if input is required for this prompt type
        if (typeConfig.requiresInput && !currentPrompt) {
            showNotification(`Please enter a prompt first to use ${typeConfig.name} mode`, 'warning');
            return;
        }

        // Show loading state
        const button = document.querySelector('#llm_prompt_generator');
        const originalText = button.innerHTML;
        button.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${typeConfig.waitName}...`;
        button.disabled = true;

        // Get the appropriate line ending for the current platform
        const lineEnding = getLineEnding();
        
        // Parse existing prompts to get count
        const existingPrompts = currentPrompt ? currentPrompt.split(/\r?\n/).filter(p => p.trim()) : [];
        const numExistingPrompts = existingPrompts.length;
        
        // Generate multiple prompts (1 by default, or based on existing count)
        const numToGenerate = Math.max(1, numExistingPrompts);
        const generatedPrompts = [];
        let successCount = 0;

        for (let i = 0; i < numToGenerate; i++) {
            try {
                const generatedPrompt = await generatePromptWithLLM(existingPrompts[i], selectedPromptType);
                
                if (generatedPrompt) {
                    // Clean up the generated prompt
                    const cleanedPrompt = cleanPromptText(generatedPrompt, lineEnding);
                    generatedPrompts.push(cleanedPrompt);
                    successCount++;
                }
            } catch (error) {
                console.error(`Error generating prompt ${i + 1}:`, error);
                // Continue with other generations even if one fails
            }
        }

        if (generatedPrompts.length > 0) {
            // Combine existing and new prompts
            let finalPrompt = '';
            finalPrompt += generatedPrompts.join(lineEnding);
            
            // Insert the combined prompts into the field
            promptField.value = finalPrompt;
            
            // Trigger any change events that might be needed
            promptField.dispatchEvent(new Event('input', { bubbles: true }));
            promptField.dispatchEvent(new Event('change', { bubbles: true }));
            
            showNotification(`Generated ${successCount} ${typeConfig.name.toLowerCase()} prompt${successCount !== 1 ? 's' : ''} successfully!`, 'success');
        } else {
            showNotification('No prompts generated', 'warning');
        }
        
        // Restore button state
        button.innerHTML = originalText;
        button.disabled = false;
    }


    // Get the appropriate line ending for the current platform
    function getLineEnding() {
        // Detect platform line ending
        if (typeof navigator !== 'undefined' && navigator.platform) {
            if (navigator.platform.indexOf('Win') !== -1) {
                return '\r\n'; // Windows
            }
        }
        return '\n'; // Unix/Linux/Mac (default)
    }

    // Clean up prompt text by removing extra line endings and normalizing
    function cleanPromptText(text, lineEnding) {
        if (!text) return '';
        
        // Remove all line endings and replace with spaces
        let cleaned = text.replace(/\r?\n/g, ' ');
        
        // Remove extra whitespace
        cleaned = cleaned.replace(/\s+/g, ' ').trim();
        
        // Handle quoted text - if there's a leading quote, find the matching end quote
        if (cleaned.startsWith('"') || cleaned.startsWith("'")) {
            const startQuote = cleaned[0];
            const endQuoteIndex = cleaned.indexOf(startQuote, 1);
            
            if (endQuoteIndex !== -1) {
                // Extract content between quotes
                cleaned = cleaned.substring(1, endQuoteIndex);
            } else {
                // No matching end quote found, use the entire string after the opening quote
                cleaned = cleaned.substring(1);
            }
        }
        
        return cleaned;
    }

    //Model needs to have "xl" in the filename to be recognized as an xl model.
    //add any special cases as needed.
    function isModelXl(modelName) {
        let result = false;
        if (modelName.search(/xl/i)>=0 || modelName.search(/playground/i)>=0 || modelName.search(/disneyrealcartoonmix/i)>=0  || modelName.search(/mobius/i)>=0 
        || modelName.search(/zovya/i)>=0) {  //Zovya models appear to mostly be Pony XL -- need to update if there are SD 1.5 models instead
        result = true;
        }  
        return result;
    }

    function isModelFlux(modelName) {
        if (modelName == stableDiffusionModelField.value  // These model-check functions are only accurate if using the same model that's in the input field
          && ((typeof isFluxModel === 'function' && isFluxModel())
          || (typeof isChromaModel === 'function' && isChromaModel()))) {  // newer ED functions added around 10/2025
          return true;
        }
        //if we're unsure from the internal check, use the filename as a fall-back.
        
        // Combined regex for all Flux-related terms
        return /flux|lyhAnime_kor|chroma|sd3|qwen|krea/i.test(modelName);
      }
    const commonInstructions = ` Focus on visual elements and avoid extraneous information. 
Keep to a consistent style and avoid multiple styles.
Keep prompts concise but detailed. Do not include any other text than the prompt. Do not explain your reasoning or display your thought process - only include the prompt. `;
    const variationStyles = [
        'keep the original artistic style',
        'keep the original artistic style',  //inserted duplicate to increase probability of selection
        'anime',
        'octane render',
        'realistic',
        'photographic',
        'painterly',
        'illustration',
        'comic',
        'oil painting with visual brushstrokes',
        'digital painting'
    ];

    function randomVariationStyle() {
        const style = variationStyles[Math.floor(Math.random() * variationStyles.length)];
        return style === 'keep the original artistic style'
            ? 'Keep the original artistic style.'
            : `Use ${style} as the artistic style.`;
    }

    // Prompt type configurations
    const promptTypes = {
        enhance: {
            name: 'Enhance',
            waitName: 'Enhancing',
            description: 'Improve and expand existing prompt with more details',
            systemPrompt: (hasPrompt) => `You are an expert at creating detailed, artistic prompts for AI image generation. 
Generate creative, descriptive prompts that include artistic terms, lighting, composition, style, and technical details.
`
                + (hasPrompt
                    ? `Refine the prompt to keep the overall vision intact while enhancing the descriptions of lighting, mood, color palette, art style, camera settings, and other visual elements.`
                    : `Create a new, original prompt with a clear subject and descriptions of lighting, mood, color palette, art style, camera settings, and other visual elements.`)
                + commonInstructions,
            userPromptTemplate: (currentPrompt) => 
                currentPrompt 
                    ? `Improve and expand this image prompt with more artistic and technical details: "${currentPrompt}"`
                    : 'Create an image prompt using a subject and artistic and technical details',
            temperature: 0.85,
            requiresInput: false
        },
        variation: {
            name: 'Variation',
            waitName: 'Varying',
            description: 'Create creative variations with somewhat different artistic directions',
            systemPrompt: `You are an expert at creating creative variations of AI image generation prompts. 
Your goal is to take an existing prompt and create a slightly different prompt. Follow the specified artistic style.
Do not change all elements of the prompt, just make it slightly different. Maintain most elements of the original prompt.`
                + commonInstructions,
            userPromptTemplate: (currentPrompt) => 
                `Create a creative variation of this image prompt. Make it somewhat different while maintaining artistic quality: "${currentPrompt}"
${randomVariationStyle()}`,
            temperature: 0.9,
            requiresInput: true
        },
        difference: {
            name: 'Difference',
            waitName: 'Differentiating',
            description: 'Create creative, large variations with different artistic directions',
            systemPrompt: `You are an expert at creating creative variations of AI image generation prompts. 
Your goal is to take an existing prompt and create a NEW, DIFFERENT prompt. Follow the specified artistic style.
Consider, what is the character?  What is the character doing and interacting with? 
Be creative and divergent - change the mood, lighting, composition, or subject interpretation.
Not all elements need to be changed - sometimes it's better to change only one or two elements to create a new and interesting variation.`
                + commonInstructions,
            userPromptTemplate: (currentPrompt) => 
                `Create a creative variation of this image prompt. Make it significantly different while maintaining artistic quality: "${currentPrompt}"
${randomVariationStyle()}`,
            temperature: 0.9,
            requiresInput: true
        },
        booru: {
            name: 'Booru',
            waitName: 'Working',
            description: 'Improve and expand existing prompt with more details and booru tags',
            systemPrompt: (hasPrompt) => `You are an expert at creating AI image generation prompts. 
Your goal is to ${hasPrompt ? 'take an existing prompt and embellish it' : 'create a new prompt'} using a few booru-style tags. This is more commonly used for anime prompts.`
                + commonInstructions +
`Not all elements of the prompt need to be turned into booru tags.
Use tags appropriately, taking care not to mix styles and types haphazardly nor randomly. For example, don't mix anime-related tags with painterly or brush stroke.
Keep part of the prompt descriptive, only adding a few booru tags. Some booru tags can be varied by color or other minor changes.
Do not include any other text than the prompt. Here is an example (partial) list of possible tags (comma-separated): 1girl, 1boy, female, solo, from above, from side, holding sword,
battoujutsu stance, fighting stance, ready to draw, shirt, long sleeves, jacket, white shirt, necktie, choker, collared shirt, pants, jeans, miniskirt, skirt, black jacket, floating hair, ribbon, sitting, standing,
unsheathing, katana, hair between eyes, looking at viewer, looking away, parted lips, absurdres, fingerless gloves, thighhighs, full body, cowboy shot, hand on own hip, hand on belt, elbow on thigh, contrapposto,
painterly, brush stroke, masterpiece, portrait, landscape, digitigrade, furry, feral, sidelocks, ahoge, bangs, ponytail, twintails, braids, twin braids, blush, 1980s (style), 1990s (style), 2000s (style), retro artstyle,
mole, fang, closed mouth, scarf, jeans, grin, blonde hair, mug, alcohol, green eyes, white hair, brown hair, multicolored hair, long hair, dark skin, tan, earrings, elf ears, hair ornament, sunglasses, holding food,
^ ^, > <, v, one eye closed, shoes, crop top, black gloves, blue eyes, clenched teeth, official art, anime coloring, cel rendering, pixel_art, outline, synthwave, vaporwave, cyberpunk, steampunk, happy, nervous`,
            userPromptTemplate: (currentPrompt) => 
                currentPrompt 
                ? `Improve and expand this image prompt with more artistic and technical details, adding booru tags as appropriate: "${currentPrompt}"`
                : 'Create an image prompt using a subject and artistic and technical details, including booru tags.',
            temperature: 0.9,
            requiresInput: false
        }
    };

    // Call the LLM API to generate a prompt based on type
    async function generatePromptWithLLM(currentPrompt = '', promptType = 'enhance') {
        const typeConfig = promptTypes[promptType];
        if (!typeConfig) {
            throw new Error(`Unknown prompt type: ${promptType}`);
        }

        // Check if input is required for this prompt type
        if (typeConfig.requiresInput && !currentPrompt.trim()) {
            throw new Error(`Prompt type '${promptType}' requires an existing prompt`);
        }

        // Create system prompt with model-specific token limit
        const baseSystemPrompt = typeof typeConfig.systemPrompt === 'function'
            ? typeConfig.systemPrompt(!!currentPrompt.trim())
            : typeConfig.systemPrompt;
        const systemPrompt = baseSystemPrompt + 
            (!isModelFlux($("#editor-settings #stable_diffusion_model")[0].dataset.path) 
                ? " Please keep it brief. It's an SDXL model with a 75 token limit." 
                : "");

        // Generate user prompt
        const userPrompt = typeConfig.userPromptTemplate(currentPrompt);

        let requestPayload = {
            prompt: `${systemPrompt}\n\nUser: ${userPrompt}\n\nAssistant:`,
            max_tokens: 300,
            temperature: typeConfig.temperature,
            top_p: 0.95,
            top_k: 20,
            stop: ["\nUser:", "\nHuman:", "\nAssistant:", "\nAI:"]
        };

        //the model is not needed for Ooobabooga text UI, but it's needed for ollama
        if (LLMSettings.model!==undefined && LLMSettings.model!=="") {
            requestPayload.model = LLMSettings.model;
        }

        let lastError;
        
        for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), config.timeout);

                const response = await fetch(resolveApiEndpoint(), {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(requestPayload),
                    signal: controller.signal
                });

                clearTimeout(timeoutId);

                if (!response.ok) {
                    console.error(`HTTP error! status: ${response.status}`);
                    throw new Error(`HTTP error! status: ${response.status}`);
                }

                const data = await response.json();
                
                // Handle OpenAI-compatible completions response
                if (data.choices && data.choices.length > 0) {
                    const generatedText = data.choices[0].text.trim();
                    if (generatedText) {
                        return generatedText;
                    }
                    console.error(`No Choices found in data response`);
                }

                console.error(`No completion found in response`);
                throw new Error('No completion found in response');

            } catch (error) {
                lastError = error;
                console.warn(`LLM API attempt ${attempt} failed:`, error.message);
                
                if (attempt < config.maxRetries) {
                    // Wait before retrying (exponential backoff)
                    await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
                }
            }
        }

        throw lastError || new Error('All retry attempts failed');
    }

    // Show notification to user
    function showNotification(message, type = 'info') {
        // Create notification element
        const notification = document.createElement('div');
        notification.textContent = message;
        notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 10px 15px;
            border-radius: 5px;
            color: white;
            font-weight: bold;
            z-index: 10000;
            max-width: 300px;
            word-wrap: break-word;
            animation: slideIn 0.3s ease-out;
            box-shadow: 0 2px 10px rgba(0,0,0,0.3);
        `;

        // Set background color based on type
        switch (type) {
            case 'success':
                notification.style.backgroundColor = '#4CAF50';
                break;
            case 'error':
                notification.style.backgroundColor = '#f44336';
                break;
            case 'warning':
                notification.style.backgroundColor = '#ff9800';
                break;
            default:
                notification.style.backgroundColor = '#2196F3';
        }

        // Add CSS animation if not already present
        if (!document.querySelector('#llm-notification-styles')) {
            const style = document.createElement('style');
            style.id = 'llm-notification-styles';
            style.textContent = `
                @keyframes slideIn {
                    from { transform: translateX(100%); opacity: 0; }
                    to { transform: translateX(0); opacity: 1; }
                }
            `;
            document.head.appendChild(style);
        }

        // Add to page
        document.body.appendChild(notification);

        // Remove after 5 seconds
        setTimeout(() => {
            if (notification.parentNode) {
                notification.parentNode.removeChild(notification);
            }
        }, 5000);
    }

    // Wait for the prompt history dropdown to be available and insert our button
    function waitForPromptHistoryAndInsert() {
        let tries = 0;
        const maxTries = 100;
        const interval = setInterval(() => {
            tries++;
            const hasHistory = !!document.querySelector('#prompt_history');
            const hasNegative = (typeof negativePromptField !== 'undefined' && negativePromptField) || document.querySelector('#negative_prompt');
            if (hasHistory || hasNegative) {
                clearInterval(interval);
                insertLLMButton();
            } else if (tries >= maxTries) {
                clearInterval(interval);
                console.warn('LLM Prompt Generator: UI anchors not found after maximum attempts');
            }
        }, 100);
    }

    // Setup settings UI
    function setup() {
        // Add new UI panel to left sidebar
        var llmSettings = document.createElement('div');
        llmSettings.id = 'llm-settings';
        llmSettings.classList.add('settings-box');
        llmSettings.classList.add('panel-box');
        let tempHTML =  
            `<h4 class="collapsible">LLM Settings
              <i id="reset-llm-settings" class="fa-solid fa-arrow-rotate-left section-button">
              <span class="simple-tooltip top-left">
              Reset LLM Settings
              </span>
              </i>
            </h4>
            <!-- internal CSS like this outside of the <head> is not standards-compliant, but seems to work -->
            <style>
              .simple-tooltip.top-right {
                  top: 0px;
                  right: 0px;
                  transform: translate(calc(100% - 15%), calc(-100% + 15%));
              }
              :hover > .simple-tooltip.top-right {
                  transform: translate(80%, -100%);
              }

              .simple-tooltip.bottom-right {
                  bottom: 0px;
                  right: 0px;
                  transform: translate(calc(100% - 15%), calc(100% - 15%));
              }
              :hover > .simple-tooltip.bottom-right {
                  transform: translate(80%, 100%);
              }

              .simple-tooltip.bottom-left {
                  bottom: 0px;
                  left: 0px;
                  transform: translate(calc(-100% + 15%), calc(100% - 15%));
              }
              :hover > .simple-tooltip.bottom-left {
                  transform: translate(-80%, 100%);
              }
            </style>
            <div id="llm-settings-entries" class="collapsible-content" style="display: block;margin-top:15px;">
            <div><ul style="padding-left:0px">
              <li><b class="settings-subheader">LLM Settings</b></li>
              <li class="pl-5">
              <label for="llm_api_url">LLM API URL:</label>
              <input type="text" id="llm_api_url" name="llm_api_url" value="`+(LLMSettings.apiUrl || "")+`" onchange="setLLMSettings()" placeholder="http://127.0.0.1:5000" style="width: 100%; max-width: 300px; padding: 4px; margin-top: 5px;">
              <small style="display: block; margin-top: 5px; color: #666;">Base URL with port (e.g., http://127.0.0.1:5000). Leave empty to use default.</small>
              </li>
              <li class="pl-5">
              <label for="llm_model">Model (for Ollama):</label>
              <input type="text" id="llm_model" name="llm_model" value="`+(LLMSettings.model || "")+`" onchange="setLLMSettings()" placeholder="llama2" style="width: 100%; max-width: 300px; padding: 4px; margin-top: 5px;">
              <small style="display: block; margin-top: 5px; color: #666;">Model name (e.g., llama3.2, mistral, gemma3:4b). Required for Ollama. May leave empty for Oobabooga.</small>
              </li>
            </ul></div>
            </div>`;
        llmSettings.innerHTML = tempHTML;
        var editorSettings = document.getElementById('editor-settings');
        if (editorSettings && editorSettings.parentNode) {
            editorSettings.parentNode.insertBefore(llmSettings, editorSettings.nextSibling);
            createCollapsibles(llmSettings);

            const icon = document.getElementById('reset-llm-settings');
            if (icon) {
                icon.addEventListener('click', llmResetSettings);
            }

            // Load settings from storage
            llmResetSettings(null);
        }
    }

    // Initialize the plugin
    function init() {
        // Setup settings UI
        setup();
        
        // Try to insert immediately if elements are already available
        if (document.querySelector('#prompt_history')) {
            insertLLMButton();
        } else {
            // Wait for elements to be available
            waitForPromptHistoryAndInsert();
        }
    }

    // Start the plugin when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    console.log('LLM Prompt Generator Plugin loaded successfully');

})();

// Save settings to localStorage
function setLLMSettings() {
    const apiUrlField = document.getElementById('llm_api_url');
    const modelField = document.getElementById('llm_model');
    if (apiUrlField) {
        LLMSettings.apiUrl = apiUrlField.value.trim();
    }
    if (modelField) {
        LLMSettings.model = modelField.value.trim();
    }
    localStorage.setItem('LLM_Plugin_Settings', JSON.stringify(LLMSettings));
}

// Load settings from localStorage or set defaults
function llmResetSettings(reset) {
    let settings = JSON.parse(localStorage.getItem('LLM_Plugin_Settings'));
    if (settings == null || reset != null) {
        // Set defaults
        LLMSettings.apiUrl = "";
        LLMSettings.model = "";
    } else {
        // Load from storage
        LLMSettings.apiUrl = settings.apiUrl ?? "";
        LLMSettings.model = settings.model ?? "";
    }

    // Update UI fields
    const apiUrlField = document.getElementById('llm_api_url');
    if (apiUrlField) {
        apiUrlField.value = LLMSettings.apiUrl || "";
    }
    const modelField = document.getElementById('llm_model');
    if (modelField) {
        modelField.value = LLMSettings.model || "";
    }

    // Save settings
    localStorage.setItem('LLM_Plugin_Settings', JSON.stringify(LLMSettings));
} 