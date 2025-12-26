
import { Document, Packer, Paragraph, TextRun, HeadingLevel, ImageRun, AlignmentType } from "docx";
import { OCRResult } from "../types";

function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export const generateStructuredDocx = async (
  folderName: string, 
  results: OCRResult[],
  summary?: string
): Promise<Blob> => {
  const children: any[] = [
    new Paragraph({
      text: `Журнал: ${folderName}`,
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      spacing: { after: 600 },
    })
  ];

  // Добавляем Саммари в начало, если оно есть
  if (summary) {
    children.push(new Paragraph({
      text: "КРАТКОЕ СОДЕРЖАНИЕ (AI SUMMARY)",
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 400, after: 200 },
    }));
    
    summary.split('\n').forEach(line => {
      if (line.trim()) {
        children.push(new Paragraph({
          children: [new TextRun({ text: line.trim(), size: 22 })],
          spacing: { after: 150 },
        }));
      }
    });
    
    children.push(new Paragraph({
      text: "",
      spacing: { after: 600 },
      border: { bottom: { color: "auto", space: 1, value: "single", size: 6 } }
    }));
  }

  for (const res of results) {
    const { structuredData, originalImageBase64 } = res;
    
    children.push(new Paragraph({
      text: `--- Страница из файла: ${res.fileName} ---`,
      spacing: { before: 400, after: 200 },
    }));

    for (const block of structuredData.blocks) {
      if (block.type === 'image_placeholder') {
        try {
          const imageBuffer = base64ToUint8Array(originalImageBase64);
          children.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new ImageRun({
                data: imageBuffer,
                transformation: { width: 450, height: 300 },
              }),
            ],
            spacing: { before: 200, after: 200 },
          }));
          children.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({
                text: `[Изображение: ${block.content}]`,
                italics: true,
                size: 16,
                color: "666666",
              }),
            ],
            spacing: { after: 400 },
          }));
        } catch (err) {
          console.error("Error inserting image", err);
        }
      } else if (block.type === 'heading') {
        children.push(new Paragraph({
          text: block.content,
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 300, after: 150 },
        }));
      } else if (block.type === 'author') {
        children.push(new Paragraph({
          children: [
            new TextRun({
              text: `Автор(ы): ${block.content}`,
              italics: true,
              bold: true,
            }),
          ],
          spacing: { after: 200 },
        }));
      } else if (block.type === 'toc_entry') {
        children.push(new Paragraph({
          children: [
            new TextRun({
              text: block.content,
              bold: true,
            }),
          ],
          spacing: { after: 100 },
        }));
      } else {
        children.push(new Paragraph({
          children: [new TextRun(block.content)],
          spacing: { after: 200 },
        }));
      }
    }
  }

  const doc = new Document({
    sections: [{ properties: {}, children }],
  });

  return await Packer.toBlob(doc);
};
