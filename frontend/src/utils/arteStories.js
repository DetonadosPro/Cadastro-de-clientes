// A conversão acontece no dispositivo. O servidor guarda só o JPEG final,
// reduzindo tráfego, espaço e processamento em todas as republicações.
export async function prepararArteStories(arquivo) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(arquivo.type) || arquivo.size > 15 * 1024 * 1024) {
    throw new Error('Escolha uma imagem JPG, PNG ou WebP de até 15 MB.');
  }
  const bitmap = await createImageBitmap(arquivo);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const contexto = canvas.getContext('2d');
    contexto.fillStyle = '#ffffff';
    contexto.fillRect(0, 0, 1080, 1920);
    const escala = Math.min(1080 / bitmap.width, 1920 / bitmap.height);
    const largura = bitmap.width * escala;
    const altura = bitmap.height * escala;
    contexto.drawImage(bitmap, (1080 - largura) / 2, (1920 - altura) / 2, largura, altura);
    for (const qualidade of [0.86, 0.74, 0.62, 0.5]) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', qualidade));
      if (blob && blob.size <= 1048576) {
        return new Promise((resolve, reject) => {
          const leitor = new FileReader();
          leitor.onload = () => resolve(String(leitor.result).split(',')[1]);
          leitor.onerror = () => reject(new Error('Não foi possível ler esta imagem.'));
          leitor.readAsDataURL(blob);
        });
      }
    }
    throw new Error('A imagem ficou muito grande. Envie uma versão mais simples.');
  } finally { bitmap.close(); }
}
