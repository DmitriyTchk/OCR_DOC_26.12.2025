
import { GoogleGenAI, Type } from "@google/genai";
import { StructuredPage } from "../types";

// Используем Gemini 3 Pro для более точного анализа структуры и смысловых переходов
const MODEL_NAME = 'gemini-3-pro-preview';

export const performStructuredOCR = async (
  base64Image: string, 
  mimeType: string, 
  targetLang: string
): Promise<StructuredPage> => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  
  const langInstruction = targetLang === 'none' 
    ? "Keep the original language of the text." 
    : `Translate all extracted text content into ${targetLang}.`;

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType,
            data: base64Image,
          },
        },
        {
          text: `Magazine OCR Analysis Task:
          
          1. Detect page type: 'toc' (table of contents) or 'article'.
          2. FIND PAGE NUMBER: Look at headers, footers, and corners. If found, return as 'pageNumber'.
          3. LOGICAL CONTINUITY: Check if the text at the beginning of the page continues from a previous sentence, or if it ends abruptly. If there are signs like "Continued on page..." or "...from page...", mention this.
          4. EXTRACT TEXT: Group by headings, authors, and body text blocks.
          5. IMAGES: For each image, create an 'image_placeholder' with a brief description in content.
          6. ${langInstruction}
          
          JSON output only.`
        }
      ],
    },
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          pageType: { type: Type.STRING },
          pageNumber: { type: Type.STRING },
          blocks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING, description: "heading, author, text, image_placeholder, toc_entry" },
                content: { type: Type.STRING }
              },
              required: ["type", "content"]
            }
          }
        },
        required: ["pageType", "blocks"]
      }
    },
  });

  try {
    return JSON.parse(response.text || "{}") as StructuredPage;
  } catch (e) {
    console.error("JSON Parse Error", e);
    throw new Error("AI response was not valid JSON structure.");
  }
};

export const generateSummary = async (fullText: string, targetLang: string): Promise<string> => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  const langName = targetLang === 'none' ? 'Russian' : targetLang;

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: `Create a detailed abstract/summary of this magazine issue in ${langName}. 
    Structure it logically: 
    - Overview of the issue.
    - Key articles and their main points.
    - Mention authors and key findings.
    
    Full extracted text follows: \n\n ${fullText.substring(0, 50000)}`,
  });

  return response.text || "Summary generation failed.";
};
