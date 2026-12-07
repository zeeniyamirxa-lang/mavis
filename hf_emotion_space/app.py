import gradio as gr
import spaces
import torch
from transformers import pipeline

MODEL_ID = "j-hartmann/emotion-english-distilroberta-base"
clf = pipeline("text-classification", model=MODEL_ID, tokenizer=MODEL_ID, device=0 if torch.cuda.is_available() else -1)


@spaces.GPU
def predict_emotion(text: str) -> dict:
    res = clf((text or "")[:300])[0]
    return {"emotion": res["label"], "confidence": round(float(res["score"]), 3)}


demo = gr.Interface(
    fn=predict_emotion,
    inputs=gr.Textbox(label="Text", placeholder="Type a message..."),
    outputs=gr.JSON(label="Emotion"),
    title="MAVIS Emotion Classifier",
    api_name="predict",
)

if __name__ == "__main__":
    demo.launch()
