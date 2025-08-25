-- CreateTable
CREATE TABLE `InstagramAccount` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `igUserId` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NOT NULL,
    `profilePictureUrl` VARCHAR(191) NULL,
    `followersCount` INTEGER NULL,
    `followsCount` INTEGER NULL,
    `mediaCount` INTEGER NULL,
    `pageId` VARCHAR(191) NULL,
    `encryptedPageToken` VARCHAR(191) NULL,
    `encryptedUserToken` VARCHAR(191) NULL,
    `tokenExpiresAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `InstagramAccount_igUserId_key`(`igUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InstagramMedia` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `igMediaId` VARCHAR(191) NOT NULL,
    `igUserId` VARCHAR(191) NOT NULL,
    `mediaType` VARCHAR(191) NOT NULL,
    `mediaUrl` VARCHAR(191) NULL,
    `thumbnailUrl` VARCHAR(191) NULL,
    `permalink` VARCHAR(191) NULL,
    `caption` VARCHAR(191) NULL,
    `timestamp` DATETIME(3) NULL,
    `childrenJson` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `InstagramMedia_igMediaId_key`(`igMediaId`),
    INDEX `InstagramMedia_igUserId_idx`(`igUserId`),
    INDEX `InstagramMedia_timestamp_idx`(`timestamp`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `InstagramMedia` ADD CONSTRAINT `InstagramMedia_igUserId_fkey` FOREIGN KEY (`igUserId`) REFERENCES `InstagramAccount`(`igUserId`) ON DELETE RESTRICT ON UPDATE CASCADE;
