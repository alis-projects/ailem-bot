import { useState } from 'react';
import { storageAPI } from '../../../../services/api';

export function useProductGallery(toast) {
  const [allImages, setAllImages] = useState([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [imageUrl, setImageUrl] = useState('');

  // Add image via URL
  const handleAddImageUrl = () => {
    if (imageUrl.trim()) {
      try {
        new URL(imageUrl);
        setAllImages(prev => [...prev, imageUrl.trim()]);
        setImageUrl('');
        setShowUrlInput(false);
      } catch {
        toast.error('Noto\'g\'ri URL manzili');
      }
    }
  };

  // Multi-image upload
  const handleMultiImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setUploadingImage(true);

    try {
      const maxFileSize = 5 * 1024 * 1024;
      let uploadedCount = 0;

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          if (file.size > maxFileSize) {
            toast.error(`${file.name} juda katta (max 5MB)`);
            continue;
          }

          const result = await storageAPI.uploadProductImage(file);
          setAllImages(prev => [...prev, result.url]);
          uploadedCount++;

          if (i < files.length - 1) {
            await new Promise(resolve => setTimeout(resolve, 500));
          }
        } catch (uploadError) {
          console.error(`❌ Failed to upload ${file.name}:`, uploadError);
          toast.error(`${file.name} yuklashda xatolik`);
        }
      }

      if (uploadedCount > 0) {
        toast.success(`${uploadedCount} ta rasm yuklandi`);
      }
    } catch (error) {
      console.error('❌ Image upload failed:', error);
      toast.error(`Rasm yuklashda xatolik: ${error.message}`);
    } finally {
      setUploadingImage(false);
      if (e.target) {
        e.target.value = '';
      }
    }
  };

  const handleRemoveImage = (indexToRemove) => {
    setAllImages(prev => prev.filter((_, index) => index !== indexToRemove));
  };

  const handleMoveImage = (fromIndex, toIndex) => {
    setAllImages(prev => {
      const newImages = [...prev];
      const [movedImage] = newImages.splice(fromIndex, 1);
      newImages.splice(toIndex, 0, movedImage);
      return newImages;
    });
  };

  return {
    allImages, setAllImages, uploadingImage, showUrlInput, setShowUrlInput, imageUrl, setImageUrl,
    handleAddImageUrl, handleMultiImageUpload, handleRemoveImage, handleMoveImage
  };
}
