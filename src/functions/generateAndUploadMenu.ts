import html2canvas from "html2canvas";

// NUEVO: menuHash es la firma de los datos actuales del menu; se envia al backend para
// guardarla en Cloudinary y poder detectar despues si la imagen publicada esta desactualizada.
export async function generateAndUploadMenu(menuId: string, menuHash: string) {
    console.log("Generating image for:", menuId);

    const element = document.getElementById(menuId);
    if (!element) {
        throw new Error(`Element not found: ${menuId}`);
    }

    const canvas = await html2canvas(element, { scale: 2, useCORS: true });

    return new Promise<void>((resolve, reject) => {
        canvas.toBlob(async (blob) => {
            if (!blob) return reject(new Error("Blob not created"));

            const reader = new FileReader();
            reader.readAsDataURL(blob);

            reader.onloadend = async () => {
                console.log("Uploading image for:", menuId);

                try {
                    const res = await fetch("/.netlify/functions/upload-menu", {
                        method: "POST",
                        body: JSON.stringify({
                            image: reader.result,
                            id: menuId,
                            // NUEVO: guarda la firma de los datos junto a la imagen subida.
                            hash: menuHash,
                        }),
                    });

                    if (!res.ok) {
                        const text = await res.text().catch(() => "Unknown error");
                        throw new Error(`Upload failed (${res.status}): ${text}`);
                    }

                    console.log("Upload finished for:", menuId);
                    resolve();
                } catch (err) {
                    reject(err instanceof Error ? err : new Error(String(err)));
                }
            };
        }, "image/webp", 0.85);
    });
}
